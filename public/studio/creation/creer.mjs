/**
 * Créer : ce qui est demandé part à la file, une demande après l’autre.
 */
import { formatOf } from '../../formats.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { BUSY_HERE, FINISH, MODE_OF_VERB, MODES, OBJECT_PAGE, promptless } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function creer(studio) {
  const {
    etat, api, notice, blocked, onChange, ensureConversation, onWork, mayBegin, run, onMade, createBound, away, ownWork,
    whyNot, setMode, answering, approve, pageHeld, elseHeld, current, queues, nextHeld, request, ecritDans, drafts,
    slotNow, swapOf, render, triesFollowPage, lookNow, anotherTry, flights, project, sayScreen, montage, leaveLook,
    asItIs, holdAt, notHere, progress, maquette, showRequest, demandees, timeWork, upcomingTake, refresh, asItWas,
    settle, kept, laySlot, laySwap, endLook, settledHere, letGo,
  } = studio;
  // Ce que la création suivante attend avant de se proposer : que celle d'avant soit dans la file, dans l'ordre demandé.
  let launching = Promise.resolve();
  /**
   * « Créer » : ce que le panneau demande, une fois par version, laissé à la file du serveur ; le panneau reste libre. Une
   * action sur une prise (`given.verb`), ou une prise de la bobine (`given.montage`), dit elle-même quoi faire.
   */
  async function generate(given = null) {
    // (0.6.600, lot 4) « Créer » of the panel while a take of the bobine is set there: created by the bobine, in its
    // place.
    if (etat.bound && !given) return void createBound();
    const onTake = given?.verb ? given : null,
      reel = onTake?.montage ?? null;
    // (0.6.175) A take of the Bobine that cannot begin is refused with its reason, said there: it got
    // nothing back, and noted « Échec · La création n'a pas pu commencer. », with a notice from here beside it.
    const refuse = why => {
      if (reel) throw Object.assign(new Error(why), { refused: true });
    };
    // Une proposition en main, une prise de la bobine : une à la fois. Le reste se met à la suite.
    if (away() || (etat.working && (reel || !ownWork()))) return refuse(whyNot() || BUSY_HERE);
    // The character being checked: the key that generates keeps it, where the question is asked
    // (Image, the button reads « OK »). From another mode, where it reads « Générer », it is no
    // answer: the question comes back on screen instead of being taken for a yes.
    if (!onTake && etat.checking) {
      if (etat.mode === 'image') return etat.checking.resolve('ok');
      setMode('image');
      return notice('Ce personnage vous convient ? Répondez d’abord : OK, Autre image ou Annuler.');
    }
    if (!onTake && answering()) return approve();
    if (reel && etat.settling) return refuse(BUSY_HERE);
    const reason = reel ? blocked() : pageHeld() || elseHeld() || (onTake ? '' : current()?.unavailable || (queues() ? nextHeld() : ''));
    if (reason) {
      refuse(reason);
      return notice(reason);
    }
    let wanted;
    try {
      wanted = onTake ?? request();
      if (!onTake) etat.poses[etat.mode] = ecritDans(drafts[etat.mode]);
      // (0.6.909) Asked for a place of the track: said with the request, laid once made.
      const slot = !onTake && etat.mode === 'image' && !wanted.finish ? slotNow() : null;
      if (slot) wanted = { ...wanted, slot: { id: slot.id, side: slot.side } };
      const swap = onTake ? null : swapOf(wanted);
      if (swap) wanted = { ...wanted, swap };
    } catch (error) {
      etat.failure = error.message;
      return render();
    }
    // Asked once the creation can go (0.6.90): asked before, a « yes » cost the conversation set aside
    // for a creation that then did not go (an image missing, a seed refused).
    // (The user said no to what it costs: nothing to say again in the Bobine.)
    // (Rien à demander : elle part dans le même geste.)
    const may = mayBegin();
    if (may !== true && !(await may)) return refuse('');
    // (0.6.554) A creation that is not the proposal's (a proposal goes by approve): what Moodix AI set and its summary
    // go. Stopped, they stayed (the mock-up, c4), and stayed on during a take of the user's own, for good if it failed.
    etat.lit = null;
    // (0.6.254) « − 3 + »: three takes one after the other. Not a take of the Bobine nor an action on a take, which make
    // one; a take of the Bobine puts the tries back to 1. (0.6.260) Nor the page Agrandir (Interpoler): it made the same
    // enlargement three times.
    triesFollowPage();
    const total = onTake || wanted.finish ? 1 : etat.tries,
      versions = total > 1 ? crypto.randomUUID() : '',
      look = onTake ? null : lookNow();
    if (reel) etat.tries = 1;
    etat.failure = '';
    etat.billed = '';
    if (!onTake) etat.cameraOpen = false;
    const flown = [];
    for (let at = 1; at <= total; at++) flown.push(sendOne({ wanted: at === 1 ? wanted : anotherTry(wanted), look, reel, versions, series: total > 1 ? { at, total } : null }));
    // (Une prise de la bobine rend la prise faite, ou dit pourquoi il n'y en a pas.)
    const [result] = await Promise.all(flown);
    if (reel) return result;
  }
  /** La création montrée : celle qui se fait, sinon la première qui se prépare, dans le projet de la page. */
  function regard(flight = null) {
    const here = [...flights].filter(one => one.project === project()),
      next = flight ?? here.find(one => one.work.started) ?? here[0] ?? null;
    if (flight && flight.project !== project()) return;
    if (etat.working && !etat.working.flight) return;
    if (etat.working === (next?.work ?? null)) return;
    etat.working = next?.work ?? null;
    if (!etat.working) return;
    // (0.6.600) A take of the page being made: on the screen of a take, the Flux of what it becomes; one of the bobine
    // is followed on the screen of the bobine.
    etat.watched = etat.bare = null;
    // (Un plan de la bobine que le serveur fait : la scène reste où elle est.)
    if (!next.work.place && etat.screenOn === 'reel' && !next.shown) etat.screenOn = 'media';
    next.shown = true;
    sayScreen();
    render();
  }
  /**
   * Une création en route : proposée au serveur (`wanted`), réglée, laissée à la file, suivie jusqu'à sa prise. `element` :
   * une création de la file que cette page n'a pas demandée (Relancer, une page rechargée), suivie seulement.
   */
  async function sendOne({ wanted = null, element = null, look = null, reel = null, versions = '', series = null }) {
    const controller = new AbortController(),
      work = {
        // (0.6.256) Agrandir, Interpoler: their first step said, their take shown while it is made (stage).
        label: wanted?.finish ? FINISH[wanted.finish.verb].step : 'Préparation…',
        fraction: null,
        controller,
        flight: !reel,
        montage: Boolean(reel),
        series,
        ...(wanted?.finish ? { finish: wanted.finish } : {}),
        // (0.6.182) `tell`: what the Bobine hears of it, its step, how far it is, its picture so far, and how long it
        // has been (the count of the Studio, as its own line under « Générer » says it).
        ...(reel?.onProgress ? { tell: () => etat.working === work && reel.onProgress(work.label, work.fraction, work.preview, work.time) } : {}),
        // (0.6.466) What it was asked with: the screen shows it, the form is free.
        // (Un plan d'une bobine : sa place y dit où il en est.)
        ...(element?.bobine ? { place: element.bobine, tell: () => etat.working === work && montage.busyChanged() } : {}),
        ...(look ? { look } : wanted?.remake ? { look: { mode: mediaOf(wanted.remake) } } : element ? { look: { mode: MODES.some(item => item.id === element.media) ? element.media : etat.mode } } : {}),
      },
      flight = { work, project: element?.projet ?? project(), conversation: element?.conversationId ?? wanted?.remake?.conversationId ?? null },
      // Where the creation will be kept once made: the mode it was asked in.
      asked = look?.mode ?? element?.media ?? (wanted?.remake ? mediaOf(wanted.remake) : etat.mode),
      before = launching;
    // (0.6.177, « studio ne suit pas exactement ce que fait bobine ») A take of the Bobine is followed here as
    // a take of the Chat is (watch): the Studio kept as it is, then the mode of the take at once, and its
    // settings once the server has said them.
    let followed = null,
      queued = () => {};
    if (reel && etat.info) {
      leaveLook();
      followed = { before: asItIs() };
      etat.mode = MODE_OF_VERB[wanted.verb] ?? etat.mode;
    }
    if (reel) {
      etat.working = work;
      etat.watched = etat.bare = null;
      sayScreen();
    } else {
      launching = new Promise(done => (queued = done));
      flights.add(flight);
      regard();
    }
    const known = new Set(etat.runs.map(item => item.id));
    let made = null,
      result = null,
      asks = null,
      // (0.6.148) Why a take of the bobine was not made: said there, never on the form of a mode.
      refused = '',
      // (0.6.176) Stopped, from here (« Arrêter ») or on the server (the Chat's « Interrompre la réponse »,
      // a card answered « Annuler »): a stop, wherever it came from, and said with one word.
      halted = false,
      // Arrêtée une fois partie chez un service payant : ce qu'elle coûte quand même.
      spent = '';
    // (0.6.324) Stopped while the server answered: the request it made there is cancelled, as stop() does once it
    // knows it (pressed before tools/action answered, it stayed waiting on the server for its 15 minutes).
    const cancelIfStopped = () => controller.signal.throwIfAborted();
    try {
      flight.conversation ??= await ensureConversation();
      const conversationId = flight.conversation;
      if (reel) {
        // Its conversation from its first instant (0.6.81): the page may show another meanwhile, the
        // creation is still this one's, and the page follows it there.
        holdAt(conversationId, flight.project);
        onWork(conversationId, wanted.args?.prompt ?? '');
      }
      render();
      onChange();
      let proposed = null;
      if (wanted) {
        if (!reel) await before;
        cancelIfStopped();
        await etat.releasing;
        // (« Refaire » : la même demande, telle que le serveur l'a gardée.)
        proposed = asks = await (
          await api(wanted.remake ? 'tools/remake' : 'tools/action', wanted.remake ? { conversationId, project: flight.project, id: wanted.remake.id } : {
            conversationId,
            // Its takes are numbered in this project (« PRISE n »).
            project: flight.project,
            studio: true,
            name: wanted.verb,
            arguments: wanted.args,
            ...(wanted.styles.length ? { styles: wanted.styles } : {}),
            // (0.6.144) A plan of the montage: at the size of its film, set by the server for the model it chooses.
            ...(wanted.size ? { size: wanted.size } : {}),
            // (0.6.624) A version of several asked at once (« − 1 + »): kept with each take, which piles them in the
            // Archives.
            ...(versions ? { versions } : {}),
          })
        ).json();
        // (Merged with 0.6.480) Its model not on this computer any more, the tools read before had it (its files taken
        // away since): the server offers its download (`missing`), and no plan. Said (the line under the screen, the
        // Bobine), never sent on to be made.
        if (proposed.missing) throw Error(notHere(proposed.workflowName || 'Son modèle', proposed.missing));
        // (0.6.714) A CLOUD model asked, another one proposed (or the other way round): nothing goes, and why.
        const switched = cloudStudio.cloudMismatch(wanted, proposed);
        if (switched) throw Error(switched);
        work.requestId = proposed.requestId;
        cancelIfStopped();
        // The size chosen here, where the workflow sets its own.
        const shown = proposed.plan?.parameters ?? {},
          edits = Object.fromEntries(Object.entries(wanted.edits).filter(([key, value]) => shown[key] !== value));
        if (Object.keys(edits).length) {
          proposed = asks = await (
            await api('tools/revise', { requestId: proposed.requestId, approvalToken: proposed.approvalToken, edits })
          ).json();
          work.requestId = proposed.requestId;
          cancelIfStopped();
        }
        // (0.6.549) Its maquette drawn at the size and the length of this very proposal, and given to it.
        if (wanted.maquette && proposed.maquette) {
          work.label = 'Moodix prépare la caméra';
          if (etat.working === work) progress();
          await maquette.guide(proposed, { conversationId, ...wanted.maquette }, { signal: controller.signal });
        }
        if (followed) {
          // What it is made with: its model, its text, its format, its length, its photos (the Flux starts from them).
          showRequest({ tool: wanted.verb, ...proposed });
          render();
        }
      }
      const done = await run(proposed, {
        signal: controller.signal,
        conversationId,
        project: flight.project,
        ...(element ? { element } : {}),
        // (0.6.180) Asked in the Bobine: written so in the conversation, for the model.
        bobine: Boolean(reel),
        // (0.6.181) Where it goes there: found again by the Bobine when the page is reloaded meanwhile.
        ...(reel && wanted.place ? { bobinePlace: wanted.place } : {}),
        // Dans la file : la suivante peut s'y mettre à son tour.
        onQueued: id => {
          work.queued = true;
          if (look && id) demandees.set(id, look);
          queued();
          if (etat.working === work && !work.started) {
            work.label = 'En attente';
            progress();
          }
        },
        onStart: () => {
          work.started = true;
          if (work.label === 'En attente') work.label = 'Préparation…';
          if (!reel) regard(flight);
          if (etat.working === work) progress();
        },
        // Suivie sans avoir été demandée ici (un plan, une page rechargée) : son cadre est le sien, pas celui du panneau.
        onForme: ({ largeur, hauteur }) => {
          if (!work.look || work.look.shape || !(largeur > 0 && hauteur > 0)) return;
          work.look.shape = { ratio: largeur / hauteur, label: formatOf(largeur, hauteur)?.id ?? '' };
          if (etat.working === work && !away()) render();
        },
        onProgress: (label, fraction, preview, time) => {
          Object.assign(work, {
            label: typeof label === 'string' && label ? label : work.label,
            fraction: Number.isFinite(fraction) ? fraction : work.fraction,
            preview: preview ?? work.preview,
          });
          if (!work.started) {
            work.started = true;
            if (!reel) regard(flight);
          }
          if (etat.working !== work) return;
          timeWork(time);
          progress();
          work.tell?.();
        },
      });
      if (done.made) made = '';
      else if (!done.record) {
        // (0.6.714) « Annuler » in the window of the price of a CLOUD creation: stopped, nothing paid.
        halted = done.cancelled === true || done.denied === true;
        if (halted) spent = done.error ?? '';
        throw Error(done.error || 'La génération a échoué.');
      } else made = done.record.id;
      // (0.6.466) The page of a creation is left only by that very one: the form was free meanwhile. (24/12) Jamais par une
      // création qui ne vient pas du panneau (`look`) : « Refaire », « Relancer », un plan que le serveur fait.
      if (look && etat.extending && look.extending?.id === etat.extending.id) etat.extending = null;
      // (0.6.256) A video made from the picture « Animer » put: its screen shows the take, not the picture. (0.6.261)
      // Once made only: refused or stopped, the picture stays under « DÉBUT » (it went as the video left).
      if (look && asked === 'video' && look.animated === etat.animated) etat.animated = null;
    } catch (error) {
      halted ||= controller.signal.aborted;
      // Pas encore dans la file : sa proposition ne reste pas à attendre au serveur.
      if (asks?.requestId && !work.queued && !work.started) api('tools/cancel', { requestId: asks.requestId }).catch(() => {});
      const said = halted ? spent || 'Génération arrêtée.' : error.message;
      // (0.6.555) An object refused for the background of its image: that image keeps « Générer » greyed (objectHeld).
      if (promptless(asked) && !halted && OBJECT_PAGE.refused.test(said) && wanted?.args?.source)
        etat.objectHeld = { key: JSON.stringify(wanted.args.source), reason: said };
      if (reel) refused = said;
      // (Dans la file, elle garde sa ligne et sa raison : dite sous l'écran seulement si rien d'autre ne se fait.)
      else if (flights.size < 2 || !work.queued) etat.failure = said;
      // (0.6.602) The number the take would have had: « La 71 n’a pas pu être créée » (the pill).
      etat.failedTake = halted ? null : upcomingTake();
    } finally {
      queued();
      flights.delete(flight);
      if (etat.working === work) etat.working = null;
      regard();
      // Held until its take is on its own screen (settling, 0.6.87).
      if (reel) etat.settling = true;
      try {
        await refresh().catch(() => {});
        // It stays on the screen, as the gallery lists it (with the addresses it is shown from). (Faite, son travail plus
        // lisible : la nouvelle prise de sa conversation.)
        const record =
          made === null
            ? null
            : etat.runs.find(item => (made ? item.id === made : !known.has(item.id) && item.conversationId === flight.conversation && mediaOf(item) === asked));
        result = record || null;
        // (0.6.602) Said by the pill of the conversation for a second.
        if (record) onMade(record);
        etat.billed = cloudStudio.cloudBilled(record);
        if (followed) {
          // (0.6.177) As after a take of the Chat (unwatch, showMade): the Studio as it was, then, made, the
          // take on its screen with its settings, the newest of the conversation. Not made: as it was.
          asItWas(followed.before);
          if (record) {
            // (The newest take of the conversation: `settle` shows its mode, and its settings when the Studio has its model.)
            // (0.6.192: the mode of that take alone, what was being written in another one stays.)
            etat.pinned = null;
            settle();
          }
        } else {
          // (0.6.142) In the Studio of before the conversations, a take of the bobine leaves the screen of the mode as it was.
          if (record && !reel && flight.project === project()) {
            kept[asked] = record;
            if (wanted?.slot) laySlot(wanted.slot, record);
            if (wanted?.swap) laySwap(wanted.swap, record);
            // (0.6.539) A creation made: what Moodix AI had set is lit no more (stopped, it stayed lit).
            if (etat.lit?.mode === asked) etat.lit = null;
            // (0.6.256) Agrandie or interpolée: on the screen, its page left (as a continuation is once made).
            if (wanted?.finish && etat.finishing?.record.id === wanted.finish.record.id) etat.finishing = null;
            // Made from what was looked at: those settings are the user's now, nothing to come back to.
            // (0.6.466) Only by the request asked from it: the form was free meanwhile.
            if (look?.looked) endLook();
          }
          // (0.6.251) A clip filmed again: the server has learnt what this computer took for it (`refilm.made`),
          // which the tools read before do not say. Read again at the next change of camera.
          if (record?.parameters?.refilm) etat.toolsStale = true;
          settledHere();
        }
      } finally {
        if (reel) etat.settling = false;
      }
      regard();
      onChange();
      render();
      // The page's work is over; left meanwhile, the Studio goes to the conversation shown.
      if (reel) {
        onWork(null);
        letGo();
      }
    }
    // (0.6.142) Asked by the montage: the take made, or why there is none, said there and not on the form.
    // (0.6.176) A stop is told as one (`stopped`): the Bobine notes no failure, as for its own « Arrêter ».
    if (reel && !result) throw Object.assign(new Error(refused || 'La génération a échoué.'), halted ? { stopped: true } : {});
    return result;
  }
  return { generate, sendOne };
}
