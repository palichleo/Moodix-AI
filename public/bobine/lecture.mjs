/**
 * La lecture de la bobine dans l'aperçu : ce que le film montre à la tête (`show`), ses prises et ses sons à leur place, la tête
 * qu'on déplace, la boucle, le son et le plein écran. `b` : la bobine (montage.mjs).
 */
import { icone } from '../composants/noeud.mjs';
import { isTodo, linkOf, mono, planAt, planStarts } from '../montage-model.mjs';
import { imageDeDepart } from '../studio/encours.mjs';

// (0.6.457) How near a cut the head may be and still be at it, in seconds: « Prise précédente » pressed at a cut goes
// to the one before, not to the one it is at.
const CUT_SLACK = 0.05;

export function setupLecture(b) {
  let playing = null,
    // (0.6.457, Bobine Pro) The film read again from its start when it ends; its sound cut while it is read. Kept
    // while the page lives, never in the bobine: they are ways of looking at it, not of making it.
    looping = false,
    quiet = false,
    // (0.6.439) The audio of the page, made when a player of the preview first goes beyond 100 % (null: there is
    // none, or it was refused), and what ties each player to it (loud).
    hearing;
  const ties = new WeakMap();
  function stop() {
    if (playing) playing.frame ? b.page.cancelAnimationFrame?.(playing.frame) : b.timers.clear(playing.timer);
    playing = null;
    for (const player of b.media?.players ?? []) player.pause?.();
    for (const sound of b.media?.sounds.values() ?? []) sound.pause?.();
    // (0.6.439) The audio of the page rests while the film does not play; the gesture that reads it wakes it.
    if (hearing?.state === 'running') void hearing.suspend?.()?.catch?.(() => {});
  }
  /**
   * (0.6.439) The volume of a player of the preview, as the film will have it. The slider of a sound goes to 200 %
   * and the film is made so (runner/video/montage.py), but a player stops at 100 %: between the two, nothing of the
   * difference was heard here. Above it, the player is tied to a gain of the audio of the page (Web Audio), once,
   * while the film is read (the browser lets that audio start at the gesture that reads it), and stays so. Without
   * that audio, or refused, it stops at 100 % as before.
   */
  function loud(player, volume) {
    let tie = ties.get(player);
    if (tie === undefined && volume > 1 && playing) {
      tie = null;
      try {
        if (hearing === undefined) {
          hearing = null;
          const Context = b.page?.AudioContext ?? b.page?.webkitAudioContext;
          if (Context) hearing = new Context();
        }
        if (hearing) {
          const gain = hearing.createGain(),
            source = hearing.createMediaElementSource(player);
          source.connect(gain);
          gain.connect(hearing.destination);
          tie = { source, gain };
        }
      } catch {
        tie = null;
      }
      ties.set(player, tie);
    }
    if (!tie) return void (player.volume = Math.min(1, volume));
    player.volume = 1;
    if (tie.gain.gain.value !== volume) tie.gain.gain.value = volume;
  }
  /** (0.6.439) A player no longer drawn is let go of the audio of the page: tied to it, it stayed held there. */
  function untie(player) {
    const tie = ties.get(player);
    tie?.source.disconnect?.();
    tie?.gain.disconnect?.();
  }
  /**
   * (0.6.169) The player of the preview that holds the clip at `url`: two take turns, the one shown and
   * the one that loads the next clip of the bobine meanwhile (`ahead`). Changed under the eyes, the
   * address of a single player showed black between two takes, the time the next clip was loaded.
   */
  function playerOf(url) {
    const { video, spare } = b.media;
    if (video.dataset.url === url || spare.dataset.url !== url) return video;
    // The next clip is ready in the other one: it is shown, the one before waits for the clip after.
    video.pause?.();
    video.hidden = true;
    b.media.video = spare;
    b.media.spare = video;
    return spare;
  }
  /** (0.6.169) The clip after the take shown, loaded in the player not shown, at the instant it starts. */
  function ahead(index) {
    const next = b.montage.plans[index + 1],
      url = next && !isTodo(next) && next.kind === 'video' ? b.outputOf(next.source)?.originalUrl : null;
    if (next && !isTodo(next) && next.kind === 'image') {
      // (A picture after it: asked to the browser now, there when its turn comes.)
      const picture = b.outputOf(next.source)?.originalUrl;
      if (picture && b.media.warm.dataset.url !== picture) Object.assign(b.media.warm, { src: picture }).dataset.url = picture;
    }
    if (!url || url === b.media.video.dataset.url) return;
    const { spare } = b.media;
    if (spare.dataset.url !== url) {
      Object.assign(spare, { src: url, preload: 'auto' }).dataset.url = url;
      spare.currentTime = next.from;
    } else if (spare.paused !== false && Math.abs((spare.currentTime ?? 0) - next.from) > 0.05) spare.currentTime = next.from;
    spare.muted = true;
    spare.pause?.();
    spare.hidden = true;
  }
  /** Une prise de la bobine qui se fait, sur la scène : le métal, de l'image dont elle part à celle qui vient. */
  function fluxOf(frame, fait = null, id = '', from = '') {
    if (!fait) {
      b.media?.flux?.arreter();
      if (b.media) b.media.flux = null;
      return;
    }
    if (b.media.flux?.of !== id) {
      b.media.flux?.arreter();
      b.media.flux = Object.assign(b.enCours({ depart: from ?? '' }), { of: id });
    }
    b.media.flux.poser(frame);
    b.media.flux.dire({ fraction: fait.fraction ?? null, mot: fait.label, apercu: fait.preview });
  }
  /**
   * Puts in the preview what the film shows at `head`, the clip and the sounds at their place. `tick`: a
   * moment of the film being read, sixty a second: only the time is said again, nothing else changed.
   */
  function show({ sync = true, tick = false } = {}) {
    if (!b.media) return;
    const { picture, blank, frame } = b.media,
      at = b.montage.plans.length ? planAt(b.montage, Math.min(b.head, Math.max(0, b.total() - 0.001))) : null,
      // (0.6.149) A hole of the bobine: black, as in the film; the empty bobine shows its Éclipse.
      hole = Boolean(b.montage.plans.length) && !at,
      todo = Boolean(at) && isTodo(at.plan),
      link = todo ? linkOf(b.montage, at.plan.id, b.lengthOf) : null,
      before = todo ? b.montage.plans[at.index - 1] : null,
      // (Demandé d'ici, ou suivi dans la file du serveur.)
      fait = todo ? b.beingMade(at.plan.id) : null,
      busy = Boolean(fait),
      // (0.6.148, capture 83) A take to create shows where it starts from, veiled: its start photo, or
      // the last picture of the video it continues; being made, what the engine shows of it, blurred.
      seen = !at
        ? null
        : !todo
          ? at.plan
          : fait?.preview
            ? { kind: 'image', url: fait.preview }
            : at.plan.photos?.start
              ? { source: at.plan.photos.start, kind: 'image' }
              : (link.kind === 'suite' || link.kind === 'last') && before?.source
                ? { source: before.source, kind: 'video', last: true }
                : null,
      url = seen ? (seen.url ?? b.outputOf(seen.source)?.originalUrl) : null;
    // (0.6.169) Said again only when it changes: sixty times a second while the film is read.
    const put = (where, key, value) => {
      if (where[key] !== value) where[key] = value;
    };
    put(frame.dataset, 'todo', String(todo));
    put(frame.dataset, 'busy', String(busy));
    // (0.6.874) Nothing laid: the empty screen of the Studio, its format and its size in the middle. (0.6.893, his
    // word of 13/12: « il faut que ça soit tout le temps le même ») And whenever there is no picture under the head: a
    // hole (it was a black square), a take to create that starts from nothing (it was a dark square with the Éclipse);
    // « À créer » is said at the top of the frame. (0.6.910, Léo le 14/12 : « ce texte, il devrait être au milieu… sans
    // fond… en plus gros, et en dessous, tu mets format résolution ») On that empty screen it is said in the middle,
    // above the format, in its letters; at the top left only over a picture (a take to create that starts from one).
    const empty = !url;
    put(frame.dataset, 'empty', String(empty));
    // (0.6.456) The room lit by what is under the head, read from its small picture; kept while a take is made.
    if (!busy) b.lightFrom((seen?.source && b.pictureOf(b.recordOf(seen.source))) || null);
    // (0.6.875) And its own frame, by the same take; nothing under a take being made (its own picture comes).
    b.lightScreen(!busy && seen?.source ? b.recordOf(seen.source) : null);
    blank.hidden = busy || !(empty || todo);
    // (0.6.200) « En cours » without its figure: the button of « Créer » says how far it is. (0.6.457, B02-B03) A take
    // laid shows its picture alone, its number is on the timeline; one that is not in the project any more says so.
    const said = !at
      ? ''
      : busy
        ? 'En cours'
        : todo
          ? 'À créer'
          : b.outputOf(at.plan.source)
            ? ''
            : 'Prise introuvable';
    // (0.6.600) The bobine and the take under the head, its number; the bobine alone over a take to create or a hole.
    // (0.6.926, maquette « les boutons d'une prise ») As the number of a take on the screen of the Studio: the pictogram
    // of the bobine, the number, no word (« Bobine · Prise 65 » before).
    const number = at && !todo ? b.outputOf(at.plan.source)?.take : null,
      tagged = Number.isInteger(number) ? String(number) : '';
    if (b.media.tag && b.media.tag.dataset.said !== tagged) {
      b.media.tag.dataset.said = tagged;
      b.media.tag.replaceChildren(icone('film', 'petite'), b.node('span', '', tagged ? 'Prise ' + tagged : b.montage.name));
    }
    b.sayActs(at);
    b.live.line?.cuts(cutsOf(), b.total());
    // (Une bobine vide dit « À créer », comme le Studio vide ; un trou entre deux prises ne dit rien.)
    // (Un plan à créer le dit au milieu, sur son image de départ, floue.)
    const word = said || (b.montage.plans.length ? '' : 'À créer'),
      inBlank = (empty || todo) && !busy,
      over = inBlank ? '' : said;
    if (b.media.blankWord && b.media.blankWord.textContent !== (inBlank ? word : '')) b.media.blankWord.textContent = inBlank ? word : '';
    if (b.media.caption.textContent !== over) b.media.caption.textContent = over;
    // (L'image où il arrive, pour le métal quand rien d'autre ne le commence.)
    const end = busy && at.plan.photos?.end ? b.recordOf(at.plan.photos.end) : null;
    if (url && seen.kind === 'image') {
      if (picture.dataset.url !== url) Object.assign(picture, { src: url }).dataset.url = url;
      b.media.video.pause?.();
    } else if (url) {
      const video = playerOf(url),
        wanted = seen.last ? Math.max(0, before.to - 0.05) : at.plan.from + (b.head - at.start);
      if (video.dataset.url !== url) Object.assign(video, { src: url }).dataset.url = url;
      // (0.6.457) « Couper le son »: the film is read silent, its settings untouched.
      const volume = todo || quiet ? 0 : (at.plan.volume ?? 1);
      loud(video, volume);
      video.muted = !(volume > 0);
      // Put back where the film is when it drifted, or when the head was moved by hand.
      if (sync || seen.last || Math.abs((video.currentTime ?? 0) - wanted) > 0.35) video.currentTime = wanted;
      if (playing && !todo) void video.play?.()?.catch?.(() => {});
      else video.pause?.();
    } else b.media.video.pause?.();
    picture.hidden = !(url && seen.kind === 'image');
    b.media.video.hidden = !(url && seen.kind === 'video');
    b.media.spare.hidden = true;
    // (0.6.169) The clip after it waits in the other player; a take being made shows the Flux of the Studio.
    // (0.6.170) In a hole, the clip after the hole: black is the hole, not the time it loads.
    if (at) ahead(at.index);
    else if (hole) {
      const after = planStarts(b.montage).findIndex(start => start > b.head);
      if (after >= 0) ahead(after - 1);
    }
    // (Its colours until the engine shows something: its start photo; or else the clip it goes on from, or
    // the photo it arrives on, rather than grey.)
    fluxOf(
      frame,
      fait,
      at?.plan.id,
      busy
        ? fait.preview ||
            // (0.6.179) By the rule of every screen (fluxStart): where it starts from, else where it arrives.
            imageDeDepart([
              { role: 'start_image', preview: seen?.kind === 'image' ? url : seen?.last ? b.pictureOf(b.recordOf(before.source)) : null },
              { role: 'end_image', preview: end ? b.pictureOf(end) : null },
            ])
        : '',
    );
    for (const sound of b.montage.sounds) {
      const url = b.outputOf(sound.source)?.originalUrl,
        inside = b.head >= sound.at && b.head < sound.at + (sound.to - sound.from);
      let player = b.media.sounds.get(sound.id);
      if (!url || !inside || !playing) {
        player?.pause?.();
        continue;
      }
      if (!player) b.media.sounds.set(sound.id, (player = Object.assign(b.node('audio'), { src: url, preload: 'auto' })));
      const wanted = sound.from + (b.head - sound.at);
      loud(player, quiet ? 0 : sound.volume);
      if (player.paused !== false || Math.abs((player.currentTime ?? 0) - wanted) > 0.35) player.currentTime = wanted;
      void player.play?.()?.catch?.(() => {});
    }
    for (const [id, player] of b.media.sounds) if (!b.montage.sounds.some(sound => sound.id === id)) player.pause?.();
    if (tick) sayTime();
    else b.say();
  }
  const seLit = () => Boolean(playing);
  function play() {
    if (playing) return stop(), show();
    if (!b.montage.plans.length) return;
    if (b.head >= b.total() - 0.05) b.head = 0;
    // (0.6.169) At each image of the screen when the page has them: the head glides, and a take ends
    // where it ends (twenty times a second, a clip went on 50 ms past its cut).
    const smooth = typeof b.page?.requestAnimationFrame === 'function',
      next = () => (smooth ? (playing.frame = b.page.requestAnimationFrame(tick)) : (playing.timer = b.timers.set(tick, 50)));
    const tick = () => {
      // Another page of the application is shown: the film does not go on playing behind it. (0.6.600) The bobine is
      // under the Studio now.
      const view = globalThis.document?.body?.dataset?.view;
      if (view && view !== 'studio') return stop();
      const moment = b.now();
      b.head = Math.min(b.total(), b.head + (moment - playing.at) / 1000);
      playing.at = moment;
      // (0.6.457) With the loop, the film goes on from its start.
      if (b.head >= b.total() && looping && b.total() > 0) {
        b.head = 0;
        next();
        return show();
      }
      if (b.head >= b.total()) {
        stop();
        return show();
      }
      next();
      show({ sync: false, tick: true });
    };
    playing = { at: b.now() };
    next();
    show();
    // (0.6.439) The audio of the page, made before a gesture or resting since the film stopped, waits for one.
    if (hearing?.state === 'suspended') void hearing.resume?.()?.catch?.(() => {});
  }
  function seek(seconds) {
    b.head = Math.min(b.total(), Math.max(0, seconds));
    show();
  }
  /** (0.6.457) The cuts of the bobine: where each take begins and ends, its start and its end. */
  function cutsOf() {
    const starts = planStarts(b.montage),
      cuts = new Set([0, b.total()]);
    b.montage.plans.forEach((plan, index) => {
      cuts.add(starts[index]);
      cuts.add(starts[index] + (plan.to - plan.from));
    });
    return [...cuts].sort((a, b) => a - b);
  }
  /** « Prise précédente » (-1), « Prise suivante » (1): the head at the cut before it, after it. */
  function toCut(way) {
    const cuts = cutsOf();
    seek(way < 0 ? (cuts.filter(at => at < b.head - CUT_SLACK).at(-1) ?? 0) : (cuts.find(at => at > b.head + CUT_SLACK) ?? b.total()));
  }
  function toggleLoop() {
    looping = !looping;
    sayTools();
  }
  function toggleQuiet() {
    quiet = !quiet;
    sayTools();
    show({ sync: false });
  }
  const fullOf = () => b.page?.document?.fullscreenElement ?? null;
  /** The preview and its row on the whole screen, or back in the page; Échap leaves it too. */
  function toggleFull(section) {
    const shown = b.page?.document;
    if (!shown) return;
    const asked = fullOf() === section ? shown.exitFullscreen?.() : section.requestFullscreen?.();
    void asked?.catch?.(() => {});
  }
  /** What the loop, the sound and the full screen say: pressed or not, the words of their tip. */
  function sayTools() {
    const { loop, mute, full, section } = b.live.tools ?? {};
    if (!loop) return;
    const tip = (control, words) => {
      if (control.title !== words) control.title = words;
      control.setAttribute('aria-label', words);
    };
    loop.setAttribute('aria-pressed', String(looping));
    tip(loop, looping ? 'Boucle : la bobine reprend au début' : 'Boucle');
    mute.setAttribute('aria-pressed', String(quiet));
    if (mute.dataset.quiet !== String(quiet)) mute.replaceChildren(b.icon(quiet ? 'volume-off' : 'volume'));
    mute.dataset.quiet = String(quiet);
    tip(mute, quiet ? 'Remettre le son' : 'Couper le son');
    const whole = fullOf() === section;
    if (full.dataset.full !== String(whole)) full.replaceChildren(b.icon(whole ? 'fullscreen-exit' : 'fullscreen'));
    full.dataset.full = String(whole);
    tip(full, whole ? 'Quitter le plein écran (Échap)' : 'Plein écran');
  }
  /** (0.6.169) The time alone: what a moment of the film being read changes. */
  function sayTime() {
    const time = mono(b.head),
      whole = ' / ' + mono(b.total()),
      left = b.percent(b.head);
    if (b.live.clock && b.live.clock.textContent !== time) b.live.clock.textContent = time;
    if (b.live.whole && b.live.whole.textContent !== whole) b.live.whole.textContent = whole;
    if (b.live.head && b.live.head.style.left !== left) b.live.head.style.left = left;
    // (0.6.821) Shown whole: the line of progress over the foot of its picture.
    if (b.live.progress && fullOf() === b.live.tools?.section) b.live.progress.say(b.head, b.total());
    b.live.line?.say(b.head, b.total());
    // (0.6.459, Bobine Pro, B01) The take to create under the head says so.
    lightUnder(b.live.under);
  }
  function lightUnder(list = []) {
    for (const { piece, from, to } of list) {
      const under = String(b.head >= from - 1e-6 && b.head < to - 1e-6);
      if (piece.dataset.under !== under) piece.dataset.under = under;
    }
  }
  return { stop, untie, show, seLit, play, seek, toCut, toggleLoop, toggleQuiet, fullOf, toggleFull, sayTools, sayTime };
}
