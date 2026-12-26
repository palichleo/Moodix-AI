/**
 * Axolithe ailleurs que dans le Chat : la boule et le petit chat, sur le Studio, les Archives, une prise ou les Paramètres ; et ce
 * que l'utilisateur regarde, dont la saisie parle.
 */
import { pinChat } from './fil/ecrire.mjs';
import { icone } from '../composants/noeud.mjs';
import { DONE_MS, lookedBubble, lookedOnScreen, lookedSent, lookedWords, markTakes, numeroIci, pillView, sameLook, takeMark } from '../conversation-corner.mjs';

export function axolitheAilleurs(axolithe) {
  const { $, state, mediaDialog, node, icon, busyHere, turnOf, updateControls } = axolithe;
  /** Ce qui couvre la page, Chat compris : une prise ouverte, les Paramètres. Axolithe est alors dans la boule. */
  const couverte = () => $('original-dialog').open || $('settings').open;
  /** Le petit chat s'ouvre sur le Studio, les Archives, une prise ou les Paramètres, sur ses dernières lignes. */
  function openChat() {
    if (document.body.dataset.chat === 'open' || !(['studio', 'library'].includes(state.view) || couverte())) return;
    document.body.dataset.chat = 'open';
    state.corner?.opened(true);
    pinChat($('chat-area'));
    $('prompt').focus({ preventScroll: true });
  }
  /** Il se referme (`refocus` : le clavier revient à la boule). */
  function closeChat({ refocus = false } = {}) {
    if (document.body.dataset.chat !== 'open') return Promise.resolve();
    delete document.body.dataset.chat;
    state.corner?.opened(false);
    if (refocus) axolithe.petit.boule.focus({ preventScroll: true });
    return Promise.resolve();
  }
  let done = null,
    seenFailure = '';
  /** Sa tête : « Projet / Conversation » de l'onglet ouvert. */
  const sayHead = () => axolithe.petit.titre($('thread-project-name').textContent, $('conversation-title').textContent);
  /** (0.6.602) What the pill says now (conversation-corner.mjs, pillView): composed here, no model asked. */
  function sayPill() {
    // (0.6.811) The page changed, perhaps: what was looked at is on the screen or no longer, in the Chat too.
    sayLook();
    // (0.6.711) The window folded by going to the Chat or the Archives: the input has the words of the page again (the
    // Chat said « Que créer ? » after the Studio; planche Invites: « Que voulez-vous faire ? » there).
    if (document.body?.dataset?.chat !== 'open' && windowWords && $('prompt')?.placeholder === windowWords) sayInput();
    if (invite() !== invited) sayInput();
    // Dans le Chat, seulement par-dessus lui (une prise, les Paramètres).
    if (state.view === 'chat' && !couverte()) return;
    axolithe.petit.dire(
      pillView({
        title: $('conversation-title')?.textContent || '',
        // (21/12) Celle de cette conversation (busyHere), pas la réponse d'une autre.
        answering: busyHere(),
        step: turnOf(state.conversationId)?.waitingForModel ? 'Le modèle se charge…' : 'Axolithe répond',
        asks: state.demandes?.enCours()?.bloc.nom ?? '',
        activity: state.studio?.activity?.() ?? {},
        done,
        seenFailure,
      }),
    );
    // While it works, or for its second of colours: said again a few times a second, until it rests.
    if (['working', 'done'].includes(axolithe.petit.boule.dataset.state) && !pillTimer)
      pillTimer = setTimeout(() => {
        pillTimer = null;
        sayPill();
      }, 400);
  }
  let pillTimer = null;
  /** (0.6.602) A take made: « Prise 184 créée », the pill lit for a second (chat/petit.css). */
  function madeNow(record) {
    const take = record?.outputs?.[0]?.take;
    done = { text: Number.isInteger(take) ? `Prise ${take} créée` : 'Création faite', at: Date.now() };
    sayPill();
    setTimeout(sayPill, DONE_MS + 30);
  }
  // (0.6.602) What the user looks at last: a take clicked in the Studio (its Prises, its bobine), or in the Archives.
  // (0.6.811, Léo le 05/12) `from`: where it was clicked; `lookedShown`: it is on the screen now (lookedOnScreen, in
  // conversation-corner.mjs). Its picture beside the dictation follows in every page (the Archives forgot it as one arrived, the
  // Chat never had it): in colours while it is on the screen, under a grey veil once it no longer is. Only the one on the
  // screen is the context of what is said: the words of the input, the chip of a dictation, `screen` of a message.
  let looked = null,
    lookedShown = false;
  // (0.6.841) The window of a media shows it: on the screen wherever it was opened (the Studio, the Chat).
  const windowShows = look => !look.todo && Boolean(look.id) && axolithe.assetsUI.shownTake()?.record?.id === look.id;
  const lookedOn = () =>
    lookedOnScreen(looked, state.view, look => state.studio?.showsLook?.(look), windowShows);
  /**
   * (0.6.841) A take deleted (`record`): no longer the one looked at. Its picture stayed beside the dictation, broken
   * once drawn again (its file is gone).
   */
  function lookedGone(record) {
    if (!looked || looked.todo || looked.id !== record?.id) return;
    // (Another output of the same creation stays the one looked at.)
    const take = record.outputs?.[record.outputIndex ?? 0]?.take;
    if (Number.isInteger(take) && Number.isInteger(looked.take) && take !== looked.take) return;
    lookedNow(null);
  }
  function lookedNow(next) {
    // (The same one clicked again: its picture may have come since; its chip is not written twice.)
    const again = sameLook(next ?? null, looked);
    looked = next ?? null;
    lookedShown = lookedOn();
    // Clicked while a message is being written in the small window: its chip at the place of the cursor.
    const prompt = $('prompt');
    if (!again && document.body.dataset.chat === 'open' && numeroIci(looked) !== null && prompt.value.trim()) {
      const at = typeof prompt.selectionStart === 'number' ? prompt.selectionStart : prompt.value.length,
        before = prompt.value.slice(0, at),
        mark = (before && !/\s$/.test(before) ? ' ' : '') + takeMark(looked.take) + ' ';
      prompt.value = before + mark + prompt.value.slice(at);
      prompt.setSelectionRange?.(at + mark.length, at + mark.length);
      updateControls();
    }
    sayInput();
  }
  /** (0.6.811) The page shown or the screen of the Studio changed: what was looked at is on the screen, or no longer. */
  function sayLook() {
    const now = lookedOn();
    if (now === lookedShown) return;
    lookedShown = now;
    sayInput();
  }
  /**
   * (0.6.811) The picture of what was looked at last, in a button of the dictation (`frame`: the pill's, the input's, one
   * node each, kept from one drawing to the next): in colours while it is on the screen, under a grey veil once it no
   * longer is (chat/saisie.css, .conv-look.is-before); its bubble says which. Null when there is none to show.
   */
  function lookPicture(frame) {
    if (!looked?.thumb && looked?.media !== 'audio') {
      delete frame.dataset.look;
      return null;
    }
    const key =[looked.thumb, looked.media, looked.take, looked.projet, lookedShown].join('|');
    if (frame.dataset.look === key) return frame;
    frame.dataset.look = key;
    frame.className = 'conv-look' + (lookedShown ? '' : ' is-before');
    if (looked.thumb) {
      const picture = node('img');
      // (0.6.841) A picture that cannot be read (its take deleted elsewhere, its file gone): none, never a broken one.
      const of = looked;
      picture.onerror = () => {
        if (looked !== of) return;
        looked = { ...of, thumb: '' };
        sayInput();
          };
      picture.src = looked.thumb;
      picture.alt = '';
      frame.replaceChildren(picture);
    } else frame.replaceChildren(icone('son', 'petite'));
    frame.title = lookedBubble(looked, lookedShown);
    return frame;
  }
  const inputLook = node('span', 'conv-look');
  /** (22/12, maquette) Axolithe attend une réponse de l'utilisateur : la saisie dit qu'elle en est une autre. */
  const asksYou = () => {
    const demande = state.demandes?.enCours()?.demande;
    // (Un agent en fond ne retient rien : la saisie reste celle d'Axolithe.)
    return (!demande?.fond && ![undefined, 'carte', 'remise'].includes(demande?.kind)) || Boolean(state.studio?.proposing?.());
  };
  /** Ce qu'elle dit alors ; '' : rien n'attend. */
  const invite = () => (!asksYou() ? '' : state.demandes.question() ? 'Ou répondez avec vos mots…' : 'Ou dites-lui autre chose…');
  let invited = '';
  /** (0.6.602) The words of the input of the small window follow what is looked at (« Et l’image 183 ? »). */
  let chatPlaceholder = null,
    // (0.6.711) The words the small window put there last.
    windowWords = null;
  function sayInput() {
    const prompt = $('prompt'),
      windowed = document.body.dataset.chat === 'open';
    chatPlaceholder ??= prompt.placeholder;
    if (state.dictation?.busy?.('chat')) return;
    // (0.6.811) The words of what is on the screen now; under its veil, the words of the page.
    windowWords = windowed ? lookedWords(lookedShown ? looked : null, state.view) : null;
    invited = invite();
    state.plan?.suivre();
    // (La conversation d'un sous-agent à l'écran : la saisie dit que c'est à lui qu'on écrit.)
    if (!state.vueSousAgent?.ouverte()) prompt.placeholder = invited || (windowWords ?? chatPlaceholder);
    // The picture of what is looked at, stuck to the microphone of the input (chat/saisie.css). (0.6.811) In the page Chat
    // too (it had none there), under its veil; a node of its own, for its bubble.
    const mic = $('dictate'),
      picture = lookPicture(inputLook);
    mic.classList.toggle('has-look', Boolean(picture));
    if (!picture) inputLook.remove();
    else if (picture.parentNode !== mic) mic.append(picture);
  }
  /**
   * (0.6.841, Léo le 05/12) The small window follows everywhere: from the Studio to the Archives, and over the window
   * of a take. Open, it is held by the body, beside the page (the same node, moved: its place, its size, its lines and
   * what is being written stay; `moveBefore` keeps its scroll and its focus too): from the Studio to the Archives the
   * page fades and comes back (switchView), the window stays as it is. It goes back into the page as it folds.
   * (0.6.911) Over the window of a take as over the page: that window is no longer a modal dialog (takeOpened, below).
   */
  const chatHome = $('chat-panel').parentNode;
  function hostChat() {
    const panel = $('chat-panel'),
      host = document.body.dataset.chat === 'open' ? document.body : chatHome;
    if (panel.parentNode === host) return;
    const area = $('chat-area'),
      top = area.scrollTop,
      held = panel.contains(document.activeElement) ? document.activeElement : null;
    let moved = false;
    if (typeof host.moveBefore === 'function') {
      try {
        host.moveBefore(panel, null);
        moved = true;
      } catch {
        // (Refused: moved as below.)
      }
    }
    if (!moved) host.append(panel);
    if (area.scrollTop !== top) area.scrollTop = top;
    if (held && document.activeElement !== held) held.focus?.({ preventScroll: true });
  }
  /**
   * (0.6.911, « voir une prise », étape 1) A take open: its window under the bar, the page behind it and the bar dimmed
   * and out of reach (inert, axolithe.css `body[data-take]`), but Axolithe at the top right, its small window over the
   * take. From the Chat too, where Axolithe is not otherwise: the conversation of the page is that small window while
   * the take is open, and goes back into the page as it closes. Heard by the attribute `open` of the window, in the same
   * turn: no picture is ever drawn without it.
   */
  function takeOpened() {
    const open = mediaDialog.open;
    if (open) document.body.dataset.take = 'open';
    else delete document.body.dataset.take;
    // (21/12) The buttons of the window stay alive: Réduire, Agrandir, Fermer, and the bar that moves it.
    for (const part of document.querySelectorAll('.workspace, #window-bar > :is(.barre-lieux, .onglets, .barre-vers)')) part.inert = open;
    if (state.view === 'chat' && !couverte()) void closeChat();
  }
  /** (0.6.602) The small window opened (or folded): its head, its « + », its words, its failure seen. */
  function windowOpened(open) {
    hostChat();
    axolithe.petit.ouvrir(open);
    // (Its box changes of place and of padding: its height measured again, not the one it had in the page.)
    updateControls();
    if (open) {
      sayHead();
      seenFailure = state.studio?.activity?.()?.failure?.text ?? seenFailure;
    }
    sayInput();
    sayPill();
  }
  const coin = {
    made: madeNow,
    looked: lookedNow,
    removed: lookedGone,
    // (0.6.811) What a message says of it (`screen`, `before`); the page or the screen of the Studio changed.
    sent: studioScreen => ({ ...lookedSent(looked, lookedOn(), studioScreen), ...axolithe.assetsUI.maquetteALEcran() }),
    screen: sayLook,
    mark: body => markTakes(body, node, icon),
    opened: windowOpened,
    say: sayPill,
  };
  return { couverte, openChat, closeChat, sayHead, sayPill, asksYou, sayInput, hostChat, takeOpened, coin };
}
