/**
 * Sous l’écran : la lecture, les outils d’un objet, le format et le plein écran ; à qui est l’écran, la prise ou la bobine.
 */
import { icone } from '../../composants/noeud.mjs';
import { playerLine, playerTime } from '../../take-player.mjs';
import { STEP_SECONDS } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function barreDeLEcran(studio) {
  const {
    etat, $, node, icon, gpuBlocked, onLooked, onScreen, montage, render, kept, button, toggleTake, toScreen,
    toggleScreenFull, reelShapeMenus, formatMenu, resolutionMenu, shapeModel, shapePicker, aiTarget,
  } = studio;
  // (0.6.602) What the user looks at: the last take clicked, or the take of the bobine set in the panel (looking()).
  let regarded = null;
  // (0.6.811) Said at each click, the same take again too: a take opened in the Archives meanwhile was the one looked
  // at, and this one clicked again here stayed unsaid. The page tells the same one from another (app.js, lookedNow).
  function lookAt(next) {
    regarded = next ? JSON.parse(JSON.stringify(next)) : null;
    onLooked(regarded);
  }
  /** (0.6.602) A take as the context of what is said: its kind, its number, its picture. */
  function lookOf(record) {
    if (!record) return null;
    const output = record.outputs?.[0] ?? {},
      take = output.take;
    return {
      media: mediaOf(record),
      take: Number.isInteger(take) ? take : null,
      id: record.id,
      projet: montage.projetDe(record),
      // (0.6.811) An image whose thumbnail is not kept yet: the image itself (the screen shows it, already read).
      thumb: output.thumbUrl || output.previewUrl || (mediaOf(record) === 'image' ? output.originalUrl : '') || '',
    };
  }
  /** (0.6.600) Which of the two screens shows (studio/studio.css, #atelier[data-screen]). */
  function sayScreen() {
    const page = $('atelier');
    if (page) page.dataset.screen = etat.screenOn;
    montage.sceneShows?.(etat.screenOn === 'media' && etat.info ? (studio.onStage()?.id ?? null) : null);
    onScreen();
  }
  /** (0.6.600) What plays on the screen of a take, paused: the bobine comes there. */
  function hushScreen() {
    const element = etat.shownMedia?.element,
      player = element?.querySelector?.('audio, video');
    player?.pause?.();
    element?.viewer?.()?.spin?.(false);
  }
  /**
   * (0.6.895, Léo le 13/12) The screen of the page given back while the bobine is on it, by a type clicked at the left
   * (Vidéo, Image, Son, 3D): the take that was there when it is of that type, else the screen empty, as it was left
   * (0.6.874: never the last take of the project, which nobody chose). The bobine comes back by a click on its track.
   * It was a button at the top right of each screen (« Voir la bobine », « Voir la vidéo 64 »): taken away, a take set
   * from the bobine stays set (« Après la 64 × ») whichever screen shows.
   */
  function leaveBobine() {
    if (etat.screenOn !== 'reel') return;
    // (A take being made: the screen shows it.)
    if (etat.working) {
      montage.hush?.();
      etat.screenOn = 'media';
      sayScreen();
      return render();
    }
    const record =
      etat.leftFor === undefined ? studio.onStage() : ((etat.leftFor ? etat.runs.find(item => item.id === etat.leftFor) : null) ?? kept[etat.mode] ?? null);
    if (record && mediaOf(record) === etat.mode) studio.watchTake(record);
    else backToScreen();
  }
  /** (0.6.874) The screen of the page as it was left for the bobine, with no take: nothing is put on it. */
  function backToScreen() {
    montage.hush?.();
    etat.bare = etat.mode;
    etat.screenOn = 'media';
    sayScreen();
    render();
  }
  /**
   * (0.6.868, maquette « lecteur V7 ») The same bar under a clip, a sound, an image and the bobine: the time at the left;
   * « Au début », « Reculer », the reading, « Avancer », « À la fin » in the middle; (0.6.893) the loop and the sound
   * after the time, at the left; over it the fine line of progress (`line`). With nothing to read (an image, an
   * empty screen, a take being made) they stay where they are, greyed: the player keeps its shape.
   */
  function mediaTransport() {
    const box = node('div', 'studio-transport'),
      element = etat.shownMedia?.element,
      found = element?.querySelector?.('audio, video') ?? null,
      player = !found || etat.working || gpuBlocked() ? null : found,
      lengthOf = () => (player && Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0),
      to = seconds => {
        if (player) player.currentTime = Math.max(0, Math.min(lengthOf(), seconds));
      },
      time = node('span', 'studio-times'),
      clock = node('span', 'player-clock'),
      whole = node('span', 'player-clock-total'),
      play = button('studio-play', '', () => toggleTake(), 'play'),
      first = button('studio-step', '', () => to(0), 'first'),
      back = button('studio-step', '', () => to((player?.currentTime || 0) - STEP_SECONDS), 'previous'),
      ahead = button('studio-step', '', () => to((player?.currentTime || 0) + STEP_SECONDS), 'forward'),
      end = button('studio-step', '', () => to(lengthOf()), 'end'),
      loop = button('studio-tool studio-loop', '', () => {
        if (player) player.loop = !player.loop;
        say();
      }, 'loop'),
      quiet = button('studio-tool studio-quiet', '', () => {
        if (player) player.muted = !player.muted;
        say();
      }, 'volume'),
      progress = playerLine({
        node,
        seek: to,
        home: () => globalThis.document?.querySelector?.('#studio-view .studio-block.is-preview'),
      }),
      tip = (control, words) => {
        control.setAttribute('aria-label', words);
        control.title = words;
      };
    function say() {
      const length = lengthOf(),
        [gone, all] = playerTime(player?.currentTime || 0, length).split(' / '),
        playing = Boolean(player) && !player.paused && !player.ended;
      if (clock.textContent !== gone) clock.textContent = gone;
      if (whole.textContent !== ' / ' + all) whole.textContent = ' / ' + all;
      progress.say(player?.currentTime || 0, length);
      if (play.dataset.playing !== String(playing)) play.replaceChildren(icone(playing ? 'pause' : 'play'));
      play.dataset.playing = String(playing);
      tip(play, playing ? 'Pause (Espace)' : 'Lecture (Espace)');
      const muted = Boolean(player?.muted);
      if (quiet.dataset.quiet !== String(muted)) quiet.replaceChildren(icon(muted ? 'volume-off' : 'volume'));
      quiet.dataset.quiet = String(muted);
      quiet.setAttribute('aria-pressed', String(muted));
      tip(quiet, muted ? 'Remettre le son' : 'Couper le son');
      loop.setAttribute('aria-pressed', String(Boolean(player?.loop)));
      tip(loop, player?.loop ? 'Boucle : la prise reprend au début' : 'Boucle');
    }
    tip(first, 'Au début (Origine)');
    tip(back, 'Reculer (←)');
    tip(ahead, 'Avancer (→)');
    tip(end, 'À la fin (Fin)');
    const controls = [first, back, play, ahead, end, loop, quiet];
    for (const control of controls) control.disabled = !player;
    box.classList.toggle('is-still', !player);
    // (The player outlives the drawings, shownMedia: it hears once, and tells the bar drawn last.)
    if (player) {
      if (!player.saysBar) {
        for (const event of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'seeking', 'volumechange', 'emptied'])
          player.addEventListener?.(event, () => player.saysBar?.());
      }
      player.saysBar = say;
    }
    say();
    const middle = node('div', 'studio-transport-keys');
    for (const control of controls) toScreen(control);
    // (0.6.893) The loop and the sound after the time, at the left: the right keeps the format and the full screen.
    time.append(clock, whole, loop, quiet);
    middle.append(first, back, play, ahead, end);
    box.append(time, middle);
    box.line = progress.element;
    return box;
  }
  /** (0.6.600) An object in 3D on the screen: « Recentrer la vue » and « Tourner tout seul », left of its bar. */
  function objectTools() {
    const element = etat.shownMedia?.element,
      viewer = element?.viewer?.();
    if (!element?.viewer || etat.working) return null;
    const row = node('div', 'output-actions studio-object-tools'),
      home = button('output-action', '', () => element.viewer()?.home?.(), 'recenter'),
      turn = button('output-action', '', () => {
        const on = element.viewer()?.spin?.(!element.viewer()?.spin?.());
        turn.setAttribute('aria-pressed', String(Boolean(on)));
        turn.classList.toggle('is-on', Boolean(on));
      }, 'spin');
    home.setAttribute('aria-label', 'Recentrer la vue');
    home.title = 'Recentrer la vue';
    turn.setAttribute('aria-label', 'Tourner tout seul');
    turn.title = 'Tourner tout seul';
    const spinning = Boolean(viewer?.spin?.());
    turn.setAttribute('aria-pressed', String(spinning));
    turn.classList.toggle('is-on', spinning);
    // Its viewer is ready a moment after the screen is drawn: its buttons wait for it.
    home.disabled = turn.disabled = !viewer;
    if (!viewer) home.title = turn.title = element.failed || 'L’objet se charge…';
    row.append(home, turn);
    return row;
  }
  /**
   * (0.6.600, EcranBarres, his choice 7 of 04/12) At the right of the bar, always at the same place: the format and the
   * resolution of what the panel will make, then the full screen. Greyed where they mean nothing (a sound, an object, a
   * continuation that keeps those of its clip), why in their bubble.
   */
  function screenTools(workflow) {
    const box = node('div', 'studio-tools'),
      full = toScreen(button('studio-tool studio-full', '', () => toggleScreenFull(), 'fullscreen'));
    full.setAttribute('aria-label', 'Plein écran');
    full.title = 'Plein écran';
    // (0.6.600, his choice 7) A take of the bobine set in the panel: those of the bobine.
    const lists = etat.bound && !etat.bound.sound ? reelShapeMenus() : [formatMenu(workflow), resolutionMenu(workflow)];
    // (0.6.867) The two lists stay in the bar, unseen: what they hold and their `change` are still the truth of the
    // format and the resolution (as glass-menu keeps the <select> of each list of glass). The picker shows them.
    for (const list of lists) list.hidden = true;
    // (Unseen, they wear no light of Moodix AI: the button does, below.)
    etat.aimed = etat.aimed.filter(([element]) => !lists.includes(element));
    const model = shapeModel(workflow);
    if (model) {
      shapePicker.update(model);
      aiTarget(shapePicker.face, 'ratio');
      etat.aimed.push([shapePicker.face, 'size']);
      box.append(...lists, shapePicker.element, full);
    } else {
      shapePicker.close();
      box.append(...lists, full);
    }
    return box;
  }
  return { lookAt, lookOf, sayScreen, hushScreen, leaveBobine, mediaTransport, objectTools, screenTools };
}
