/**
 * La bande de la bobine : sa règle, sa piste de plans et ses pistes de sons, ce qu'on y presse et ce qu'on y lâche. Elle reste en
 * place d'un changement à l'autre ; seuls les plans qui ont changé sont refaits (poserLesPlans). `b` : la bobine (montage.mjs).
 */
import { icone } from '../composants/noeud.mjs';
import {
  isSoundTodo,
  isTodo,
  linkOf,
  partsOf,
  planStarts,
  snapped,
  soundRows,
  trackOf,
  withSoundTodo,
} from '../montage-model.mjs';

// (0.6.148) The tracks under their names of the maquette; a sound went on the one it was dropped on. (0.6.516) One track
// « Audio » under « Prises » (« Piste audio 1 » and « 2 » before), and a second row while sounds are laid over one
// another (soundRows): « Audio 1 » and « Audio 2 » then.
// (0.6.600, his choice 5 of 04/12) « Vidéo », the column at the right of the page being « Prises ».
const TRACKS = [['plans', 'Vidéo']],
  AUDIO = [['audio', 'Audio']],
  AUDIO_ROWS = [
    ['audio', 'Audio 1'],
    ['audio-2', 'Audio 2'],
  ];
// How near a cut of the film a sound dragged stops on it, in pixels of the timeline.
export const NEAR_PIXELS = 8;

/**
 * Les éléments d'une piste dans cet ordre : ceux qui y sont déjà n'en sortent pas, un plan déplacé bouge seul. Celui qui a
 * les touches (`tenu`) ne sort pas non plus : c'est son voisin qui passe de l'autre côté.
 */
export function ranger(lane, voulus, tenu = null) {
  if (!lane.insertBefore) return void lane.replaceChildren(...voulus);
  const restent = new Set(voulus);
  for (const ancien of [...lane.children]) if (!restent.has(ancien)) ancien.remove();
  let ici = lane.firstElementChild;
  for (const [rang, voulu] of voulus.entries()) {
    if (ici && ici !== voulu && ici !== tenu && ici.nextElementSibling === voulu && (voulu === tenu || voulus[rang + 1] !== ici)) {
      // (C'est lui qui part plus loin, il y sera remis à son tour.)
      ici.remove();
      ici = voulu;
    }
    if (ici === voulu) ici = ici.nextElementSibling;
    else lane.insertBefore(voulu, ici);
  }
}

export function setupBande(b) {
  // (0.6.516) The rows of the track « Audio » as last drawn at rest (soundRows): held as they are while a hand drags
  // on the timeline, a second row coming or going only once it is let go (the timeline grew or shrank under it).
  let audioRows = null;
  /**
   * Ce qui tient la bande : la bobine ouverte, vide ou non, une rangée de sons ou deux, la piste des images qu'on porte. Tant
   * que rien de cela ne change, la bande reste en place et seuls ses plans se remettent (poserLesPlans) ; null : refaite.
   */
  function charpente() {
    // (0.6.516) One track « Audio », two rows while sounds are laid over one another; the desk says how many, the
    // timeline is as high as they need. Held while a hand drags.
    if (!b.held || !audioRows) audioRows = soundRows(b.montage);
    if (b.root?.dataset) b.root.dataset.audio = audioRows.two ? '2' : '1';
    return b.carried && trackOf(b.carried) === 'image' ? null : [b.montage.id, !b.montage.plans.length, audioRows.two].join('|');
  }
  /** La bande de la bobine ; `suivre` : celle qui est là suit ce qui a changé, quand sa charpente est la même. */
  function timeline({ suivre = false } = {}) {
    const tenue = charpente();
    if (suivre && tenue && b.live.charpente === tenue) {
      b.sayRuler();
      poserLesPlans();
      b.sayBar();
      return b.live.timeline;
    }
    b.live.charpente = tenue;
    const { section, body } = b.block('is-output', 'montage-timeline neuf bobine'),
      ruler = b.node('div', 'montage-ruler'),
      lanes = b.node('div', 'montage-lanes'),
      headLine = b.node('span', 'montage-playhead');
    section.setAttribute('aria-label', 'Timeline de la bobine');
    b.live.timeline = section;
    b.live.lanes = lanes;
    // (It takes the keys when it is pressed: the space bar reads the film.)
    section.tabIndex = -1;
    // (0.6.904) Drawn again under a gesture: it keeps its cursor (hold).
    if (b.gesture) section.dataset.held = b.gesture;
    // (0.6.459, B01) A mark a second, a longer one every 5 s, « 0:10 » every 10 s; fewer, zoomed out (rulerMarks).
    b.live.ruler = ruler;
    b.live.regle = '';
    b.sayRuler(ruler);
    b.live.pins = new Map();
    b.live.gardes = new Map();
    b.live.pistes = [];
    // The head goes where the ruler is pressed, and follows the pointer while it is held.
    // (0.6.820, his feedback of 05/12: « ça devrait nous ramener sur la bobine ») And the bobine comes back on the
    // screen, at that instant, when a take was looked at there.
    ruler.onpointerdown = event => {
      b.aimed();
      b.seek(timeAt(event, ruler));
      b.follow(event, ruler, { slack: 0, kind: '', move: (far, time) => b.seek(time) });
    };
    if (b.carried && trackOf(b.carried) === 'image') lanes.append(b.pisteDesImages());
    for (const [id, name] of [...TRACKS, ...(audioRows.two ? AUDIO_ROWS : AUDIO)]) {
      const track = b.node('div', 'montage-track'),
        lane = b.node('div', 'montage-lane'),
        // (The small bar of what is chosen, at the scale of the lane but above it: the lane cuts what overflows.)
        layer = b.node('div', 'montage-pop-layer');
      track.dataset.track = id;
      const fin = [];
      b.live.pistes.push({ id, lane, layer, fin });
      // (0.6.149) In the void of the takes, after the bobine or in a hole (captures 71, 75, 76): a take to
      // create of 5 s, a ghost, follows the pointer with a « + »; (0.6.169, his words of 21/11) a simple
      // click lays it there, no longer a double one; pressed and pulled, a take to create is drawn there,
      // as long as it is pulled, within its hole.
      let tap = null;
      if (id === 'plans') {
        tap = b.drawable(lane);
        b.live.hint = b.node('span', 'bobine-edge-hint');
        // (0.6.695) « Premier plan », puis « + » après la dernière prise : poser un plan se voit, et se fait au clavier.
        fin.push(b.live.shade, b.addPlan(), b.live.hint);
      }
      // A press on the lane itself, beside what it holds: the head goes there, what was chosen is let go.
      // (0.6.169) On the track of the takes, where its ghost is, it lays a take to create.
      lane.onclick = event => {
        if (event.target !== lane && !b.live.shade?.contains?.(event.target)) return;
        // (The click that ends a drawing chooses nothing.)
        if (b.slid) return void (b.slid = false);
        if (tap?.(event)) return;
        if (b.chosen) {
          b.chosen = null;
          b.update();
        }
        // (0.6.820) The bobine back on the screen, at the instant pressed.
        b.aimed();
        b.seek(timeAt(event, lane));
      };
      const fits = () => {
        const kind = b.carried ? trackOf(b.carried) : '';
        return id === 'plans' ? kind === 'video' || kind === 'image' : kind === 'music' || kind === 'effects';
      };
      // (0.6.517) A file of the computer brought over the track « Audio »: taken there (importSound), nowhere else; let
      // go while the bobine works, it is refused by a sentence that says why.
      const fromComputer = event =>
        !b.carried && id !== 'plans' && [...(event.dataTransfer?.types ?? [])].includes('Files');
      lane.ondragover = event => {
        if (fromComputer(event)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          return;
        }
        if (!b.carried || !fits()) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        // (0.6.169) « On ne voit pas où on le drop »: it is drawn where it would go, the others making room.
        b.carry(id, lane, timeAt(event, lane));
      };
      lane.ondragleave = event => {
        if (event?.relatedTarget && lane.contains?.(event.relatedTarget)) return;
        b.uncarry();
      };
      // (0.6.600, lot 5, his choice 12 of 04/12) A double click where the track « Audio » is empty: a sound to create
      // of 5 s there, set in the panel of creation (« ↳ Après la 97 »).
      if (id !== 'plans') {
        lane.title = 'Double-cliquez pour poser un son à créer';
        lane.ondblclick = event => {
          if (event.target !== lane || b.held || !b.create) return;
          const made = b.newId(),
            next = withSoundTodo(b.montage, {
              id: made,
              at: snapped(b.montage, timeAt(event, lane), 0.2),
              seconds: 5,
              workflow: b.lastSound,
            });
          if (next === b.montage) return void b.notice('Cette bobine est pleine.');
          b.change(next, { select: made });
        };
      }
      lane.ondrop = event => {
        if (!b.carried) {
          if (id === 'plans' || !event.dataTransfer?.files?.length) return;
          event.preventDefault();
          return void b.importSound([...event.dataTransfer.files], timeAt(event, lane));
        }
        event.preventDefault();
        // (Laid where it was shown: the others are already where they go.)
        b.landing = '';
        b.live.drop?.remove?.();
        b.live.drop = null;
        const dropped = b.carried,
          time = timeAt(event, lane),
          box = lane.getBoundingClientRect?.();
        b.carried = null;
        // (0.6.148) A sound goes on the track it is dropped on (0.6.516: the track « Audio », either row). (0.6.149) A
        // take where it is dropped: on a take, before or after it by its middle; in a hole, there, against a neighbour.
        if (id !== 'plans') b.lay(dropped, { at: Math.round(time * 10) / 10 });
        else b.lay(dropped, { at: Math.round(time * 100) / 100, near: box?.width ? (NEAR_PIXELS * b.span()) / box.width : 0 });
      };
      track.append(b.trackName(id === 'plans' ? 'Le film' : name, id === 'plans' ? 'anime' : id === 'audio-2' ? 'note' : 'son'), lane, layer);
      lanes.append(track);
    }
    // The head is laid over the lanes, at their scale. (0.6.459, Bobine Pro, B01) Over the ruler too: its point there, its
    // line of 1 px across all the tracks.
    const over = b.node('div', 'montage-over');
    over.append(headLine);
    // (0.6.155) While the end of a video is pulled, nothing is said over the ruler: « +12.10 S » on the take says it.
    // (0.6.149) Zoomed, the bobine scrolls under the names of its tracks: −, + and « Voir toute la
    // bobine » at the top left, and Ctrl + molette, around the pointer.
    const reel = b.node('div', 'bobine-reel'),
      inner = b.node('div', 'bobine-reel-inner'),
      rule = b.node('div', 'bobine-rule-row'),
      zooms = b.node('div', 'bobine-zoom');
    // (0.6.939, maquette « la barre du haut ») Annuler and Rétablir in the corner too, before the zoom, a line between
    // them (the arrow of « Annuler » turned round); Ctrl+Z and Ctrl+Maj+Z as before.
    const undo = b.button('bouton-icone bobine-undo', '', () => b.travel(true), null, 'Annuler (Ctrl+Z)'),
      redo = b.button('bouton-icone bobine-undo', '', () => b.travel(false), null, 'Rétablir (Ctrl+Maj+Z)'),
      line = b.node('span', 'bobine-zoom-rule');
    line.setAttribute('aria-hidden', 'true');
    zooms.append(undo, redo, line);
    Object.assign(b.live, { undo, redo });
    undo.append(icone('annule'));
    redo.append(icone('retabl'));
    b.poserLeZoom({ zooms, reel, inner });
    rule.append(ruler);
    inner.append(rule, lanes, over);
    reel.append(inner);
    body.append(b.titleBar(zooms), reel);
    poserLesPlans();
    b.glide(lanes);
    Object.assign(b.live, { head: headLine, reel });
    b.suivreLaTaille();
    return section;
  }
  /** Où est le pointeur sur une piste, en secondes. */
  function timeAt(event, lane) {
    const box = lane.getBoundingClientRect?.();
    return box?.width ? Math.max(0, ((event.clientX - box.left) / box.width) * b.span()) : 0;
  }
  /**
   * Les plans et les sons, chacun à sa place sur sa piste. Un élément reste tant que ce qu'il montre est pareil (`cle`), et ne
   * change alors que de place : toute la bande se refaisait à chaque mouvement d'un plan tiré.
   */
  function poserLesPlans() {
    const starts = planStarts(b.montage),
      whole = b.span(),
      gardes = new Map();
    b.live.making = b.live.pop = b.live.drop = null;
    if (b.live.plan && !b.beingMade(b.live.planOf)) {
      b.live.plan.arreter();
      b.live.plan = b.live.planOf = null;
    }
    // (0.6.169) Drawn again under a take carried: where it goes is shown again at the next move.
    b.landing = '';
    b.live.pieces = new Map();
    // (0.6.459, Bobine Pro, B01) What paints the pictures and the wave of each take (paintPiece: all of them, and by the
    // address of their film), the takes to create the head lights (sayTime), their models (sayModels).
    b.live.paints = [];
    b.live.films = new Map();
    b.live.under = [];
    b.live.pieceModels = new Map();
    for (const { id, lane, layer, fin } of b.live.pistes) {
      const pieces = [],
        bars = [],
        row = id === 'audio-2' ? 1 : 0,
        items = id === 'plans' ? b.montage.plans : b.montage.sounds.filter(sound => (audioRows.rows.get(sound.id) ?? 0) === row);
      items.forEach(item => {
        // (While the start of a take is cut, the takes stay where they were: only that edge moves.)
        const at = id !== 'plans' ? item.at : b.ghost?.starts.has(item.id) ? b.ghost.starts.get(item.id) + (b.ghost.id === item.id ? b.ghost.shift : 0) : starts[b.montage.plans.indexOf(item)],
          todo = isTodo(item),
          made = todo && Boolean(b.beingMade(item.id)),
          // (A take to create that takes the place of the end of a video shows it, greyed, until it is made.)
          record = b.recordOf(todo ? item.replaces?.source : item.source),
          picture = id === 'plans' ? b.pictureOf(record) : '',
          // (0.6.143) A take to create that goes on from the video before it: its continuation, drawn joined
          // to it. (0.6.149) Only a suite does; one no longer joined to its video is drawn apart.
          link = todo && id === 'plans' ? linkOf(b.montage, item.id, b.lengthOf) : null,
          suite = todo && id === 'plans' && Boolean(item.todo.suite),
          joined = suite && ['suite', 'last', 'wait'].includes(link?.kind),
          state = todo ? b.stateOf(item.id) : '',
          // (0.6.600, lot 5) A sound to create: « SON À CRÉER », its text, its length, in dashes.
          soundTodo = id !== 'plans' && isSoundTodo(item),
          // (0.6.459, Bobine Pro, B01) A sound: « PRISE 97 », its text in its title.
          label =
            soundTodo
              ? state || 'Son à créer'
              : id !== 'plans'
              ? // (0.6.517) A sound brought from the computer: its name there (« pluie.mp3 »).
                b.takeLabel(item.source) || (item.source?.file ? record?.prompt || 'Son importé introuvable' : 'Son')
              : todo
                ? state || (item.replaces ? 'Sera remplacé' : suite ? '↳ Suite' : '')
                : b.takeLabel(item.source) || 'Prise introuvable',
          look = soundTodo
            ? ' is-sound is-todo is-sound-todo' + (made ? ' is-making' : '') + (state === 'Échec' ? ' is-failed' : state === 'En attente' ? ' is-waiting' : '')
            : id !== 'plans' ? ' is-sound' : todo ? ' is-todo' + (item.replaces ? ' is-replacing' : '') + (suite ? ' is-suite' : '') + (b.writing?.id === item.id ? ' is-writing' : '') + (made ? ' is-making' : '') + (state === 'Échec' ? ' is-failed' : state === 'En attente' ? ' is-waiting' : '') : '';
        // Ce qu'il montre, sa place et sa longueur à part. Un plan qui se fait est redessiné à chaque fois : son métal s'y pose.
        const parts = todo && id === 'plans' ? partsOf(item, b.limits(item)) : null,
          cle = made
            ? null
            : JSON.stringify([
                id,
                { ...item, at: 0, from: 0, to: 0 },
                ...[picture, Boolean(record), Boolean(record?.imported), label, look, id === 'plans' && b.aiLit(item.id)],
                parts && [
                  b.modelName(item),
                  parts.count > 1 && parts,
                  ['start', 'end'].map(side => item.photos?.[side] && [b.pictureOf(b.recordOf(item.photos[side])), Boolean(b.untaken(item, side))]),
                  (item.todo.subjects ?? []).map((subject, place) => [b.pictureOf(b.recordOf(subject)), Boolean(b.subjectLeft(item, place))]),
                ],
              ]);
        let garde = b.live.gardes.get(item.id);
        if (!cle || garde?.cle !== cle) garde = { cle, ...b.faireLaPiece({ id, lane, item, at, record, todo, made, soundTodo, picture, label, look }) };
        gardes.set(item.id, garde);
        const { piece, vu, peint, modele } = garde;
        Object.assign(vu, { at, item, record });
        b.mettreEnPlace(garde, at, item, joined, whole);
        pieces.push(piece);
        // (0.6.153) Lit with its line and its photos: the take first, then them.
        if (id === 'plans') b.live.pieces.set(item.id, [piece, ...(b.live.pins.get(item.id) ?? [])]);
        if (peint) {
          Object.assign(peint, { item, record });
          b.live.paints.push(peint);
          const film = b.filmKey(b.outputOf(item.source));
          if (film) b.live.films.set(film, [...(b.live.films.get(film) ?? []), peint]);
          b.paintPiece(peint);
        }
        if (modele) {
          b.live.pieceModels.set(item.id, modele);
          b.live.under.push({ piece, from: at, to: at + (item.to - item.from) });
        }
        // (Not over a take being made: nothing can be changed in it.)
        if (b.chosen === item.id && !b.held && b.making?.id !== item.id) {
          const bar = b.popOf(item, b.recordOf(item.source));
          // (0.6.155) Centred above it, kept inside the track; over its photos, it goes into the take (fitBar).
          bar.style.left = `clamp(var(--half), ${b.percent(at + (item.to - item.from) / 2)}, calc(100% - var(--half)))`;
          // (0.6.158) Where it goes in a take too narrow for it between its places of photo: at its start.
          bar.style.setProperty?.('--take', b.percent(at));
          b.live.pop = { bar, id: item.id };
          bars.push(bar);
        }
      });
      ranger(lane, [...pieces, ...fin], b.page?.document?.activeElement);
      layer.replaceChildren(...bars);
    }
    b.live.gardes = gardes;
    b.live.remettreLeVide();
  }
  return { timeline, timeAt };
}
