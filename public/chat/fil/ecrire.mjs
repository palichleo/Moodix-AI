/**
 * Le fil de la conversation : un message de l'utilisateur, une réponse d'Axolithe, leurs boutons, et la fin du fil à l'écran.
 */
import { boutonIcone } from '../../composants/bouton.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { quoteText } from '../../copy.mjs';
import { markReferences } from '../../reference-picker.mjs';
import { clipPlayer } from '../../take-player.mjs';
import { lastExchange } from '../../transcript.mjs';
import { vignette } from '../agrandir.mjs';
import { placeVide } from '../creations/cadres.mjs';
import { pasParti } from '../remettre.mjs';
import { poserLeTexte } from '../texte.mjs';
import { direSiVide } from '../vide.mjs';
import { traceDeReponse } from '../trace/trace.mjs';

/**
 * The chat on its last line, at once. The area scrolls smoothly (chat/fil.css) for the reader; done
 * so here, it stopped above an answer that grew meanwhile, and its steps read as the reader
 * scrolling up (onscroll), which then left the chat above its end.
 */
export function pinChat(area) {
  if (area.scrollTo) area.scrollTo({ top: area.scrollHeight, behavior: 'instant' });
  else area.scrollTop = area.scrollHeight;
}
/** The words of a reply of Axolithe, every step of it, as they are read (copy.mjs). */
function replyWords(article) {
  return [...article.querySelectorAll(':scope > .message-body')]
    .map(body => quoteText(body).trim())
    .filter(Boolean)
    .join('\n\n');
}

export function filDuChat(axolithe) {
  const { $, state, node, api, notice, busyHere, shownHere, iconeDuSite } = axolithe;
  function scrollToBottom() {
    if (!state.stickToBottom) return;
    direSiVide($('messages'));
    pinChat($('chat-area'));
  }
  /** `vivante` : le modèle écrit encore (une formule pas finie n'y montre pas son code). */
  function renderText(target, text, { vivante = false } = {}) {
    target.classList.add('markdown');
    poserLeTexte(target, text, {
      vivante,
      // « #ref3 » marked: its picture under the pointer.
      marquer: block => markReferences(block, node),
      quandTard: () => state.filLeger?.remesurer(target.closest('.message')),
    });
  }
  /** A clip joined to a message, in the player of a take; null when its reference is not there. */
  function messageClip(video) {
    const resource = axolithe.assetsUI.resource(video.id);
    if (!resource?.originalUrl) return null;
    // Played by the player of a take (take-player.mjs, 0.6.97), never the browser's.
    const box = node('div', 'message-video'),
      player = node('video');
    player.preload = 'none';
    player.playsInline = true;
    player.src = resource.originalUrl;
    if (resource.previewUrl) player.poster = resource.previewUrl;
    player.setAttribute('aria-label', `${video.label} · ${video.name}`);
    box.append(player, clipPlayer({ node, video: player, label: 'Lecteur · ' + video.label, what: 'la vidéo', length: resource.duration }).element);
    return box;
  }
  /** (21/12) `host` : où il va (la page de sa conversation, montrée ou mise de côté), par défaut celle montrée. */
  function userMessage(text, images, videos = [], host = null) {
    const article = node('article', 'message user');
    article.setAttribute('aria-label', 'Votre message');
    if (videos.length) {
      const previews = node('div', 'message-videos');
      for (const video of videos) {
        const clip = messageClip(video);
        if (clip) {
          previews.append(clip);
          continue;
        }
        const missing = node('span', 'message-video-missing', `▶ ${video.label} · ${video.name}`);
        previews.append(missing);
        // (23/12) A conversation opened as the page starts, its references not read yet: its clip comes once they are.
        void axolithe.assetsUI.read.then(() => {
          const late = messageClip(video);
          if (late) missing.replaceWith(late);
        });
      }
      article.append(previews);
    }
    if (images.length) {
      const previews = node('div', 'message-images');
      for (const image of images) {
        const img = node('img');
        // The stored original when there is one; the model's copy is not what the user attached.
        img.src = image.view || image.url;
        img.alt = image.name;
        img.decoding = 'async';
        // Each under its label, « #ref5 »: a file joined to a message is a reference of the project, and this is the
        // number the message and the box write (21/12; its place in the message said another's). Not kept: none said.
        const figure = node('figure', 'message-ref');
        figure.append(vignette(img, { ref: image.ref, nom: image.name }));
        if (image.ref) figure.append(node('figcaption', '', image.ref));
        previews.append(figure);
      }
      article.append(previews);
    }
    // (0.6.602) « [Prise 183] » as its chip, a dictation of the atelier said by its head (conversation-corner.mjs).
    if (text) {
      const body = markReferences(node('div', 'message-body', text), node);
      const marked = state.corner?.mark(body) ?? body,
        // (0.6.712, planche ConvPastille) « DICTÉE · 0:42 » above the bubble, at its right, not in it.
        said = marked.querySelector?.(':scope > .message-dictated');
      if (said) article.append(said);
      article.append(marked);
    }
    (host ?? $('messages')).append(article);
    return article;
  }
  /**
   * Under the last exchange: « Modifier » on what the user sent. Under each reply of Axolithe (20/12, Léo: two buttons of
   * one icon each, under the answer): copy its words, and on the last one « Régénérer ». Drawn again whenever the
   * conversation shown changes; under the pointer or the keyboard, as before.
   */
  function turnActions() {
    for (const row of document.querySelectorAll('#messages .message-actions')) row.remove();
    // Not while a reply is being written, nor for a message the application wrote itself; nor while a
    // take of it is followed again after a reload (0.6.82): its message is not over.
    // (21/12) La réponse d'une autre conversation ne les retire pas (busyHere).
    const libre = !busyHere() && !(state.work?.kind === 'follow' && shownHere(state.work.conversationId));
    if (!libre || lastExchange(state.messages) < 0) return void state.remises?.suivre({ libre });
    const geste = (icone, nom, action) => {
        const bouton = boutonIcone({ icone, nom, taille: 'petite', action });
        bouton.dataset.geste = icone;
        return bouton;
      },
      gestes = (...boutons) => noeud('div', { classe: 'message-actions' }, ...boutons);
    const sent = [...document.querySelectorAll('#messages .message.user')].at(-1),
      // The last message (0.6.99: the line said under the thread of takes no longer in it is none).
      reply = [...document.querySelectorAll('#messages > .message')].at(-1);
    sent?.append(gestes(geste('ecrit', 'Modifier ce message : sa réponse est retirée', () => axolithe.takeBack(false))));
    for (const answer of document.querySelectorAll('#messages > .message.assistant')) {
      const row = gestes(),
        words = replyWords(answer);
      if (words) {
        const copie = geste('copie', 'Copier la réponse', () => void copyReply(copie, words));
        row.append(copie);
      }
      // Not under a reply whose takes are made and only the words of Axolithe are to come (0.6.99: the chat
      // model not back after a creation): « Régénérer » would only make them again.
      if (answer === reply && reply.dataset?.regenerate !== 'no')
        row.append(geste('refaire', 'Régénérer la réponse', () => axolithe.takeBack(true)));
      if (row.children.length) answer.append(row);
    }
    // Remettre les fichiers comme avant chacune (chat/remettre.mjs).
    state.remises?.suivre({ libre });
  }
  /** « Copier la réponse » : its words copied; « Copié » a moment in its bubble, its sign a check. */
  async function copyReply(control, words) {
    try {
      await navigator.clipboard.writeText(words);
    } catch {
      notice('Copie indisponible. Sélectionnez le texte pour le copier manuellement.');
      return;
    }
    $('live-status').textContent = 'Réponse copiée.';
    const montrer = (dessin, dit) => {
      control.replaceChildren(icone(dessin, 'petite'));
      control.dataset.tip = dit;
      axolithe.helpTips.refresh(control);
    };
    montrer('coche', 'Copié');
    setTimeout(() => montrer('copie', 'Copier la réponse'), 1600);
  }
  /** Le dossier où Axolithe travaille : ses fichiers se nomment depuis lui. */
  const dossierDuProjet = () => state.agent?.workspace?.path ?? state.agent?.travaux ?? '';
  /** Ce que la trace d'une réponse de `conversation` demande à la page (chat/trace/trace.mjs). */
  const outilsDeTrace = conversation => ({
    dossier: dossierDuProjet,
    // Le contenu exact d'une étape, au serveur tant que la réponse se fait.
    lire: async appel =>
      (await api(`history/${encodeURIComponent(conversation)}/appels/${encodeURIComponent(appel)}`)).json(),
    iconeDuSite: site => iconeDuSite(site),
    ouvrirExa: () => axolithe.openExaKey(),
    dire: message => notice(message),
    sousAgent: appel => state.sousAgents?.dansLaTrace(appel) ?? [],
    // La mémoire : le projet de la conversation dit où sert un souvenir, et ses gestes partent au serveur.
    ici: () => axolithe.holderOf?.(conversation)?.projectId || state.projectId || 'inbox',
    projets: () => state.projects,
    memoire: axolithe.memoireUI?.gestes,
    ouvrirConversation: id => axolithe.memoireUI?.ouvrirConversation(id),
    // La trace s'ouvre là où l'on est : la ligne cliquée reste sous le pointeur, le fil ne retourne pas à sa fin.
    quandChange: () => {
      const area = $('chat-area');
      state.stickToBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 2;
    },
  });
  /**
   * Une réponse d'Axolithe : sa ligne et sa trace, puis, pour chaque passage du tour, ses mots, sa note et ses créations ;
   * l'étape qui se fait reste en dernier. `parent` : le passage d'avant dans le même tour ; `host` : la page de sa
   * conversation `talkId` (sinon celle à l'écran), montrée ou mise de côté ; `nom` : un sous-agent répond au sien.
   */
  function assistantMessage(parent = null, { host = null, nom = 'Axolithe', aLaMain = false, talkId = state.vueSousAgent?.conversation() ?? state.conversationId } = {}) {
    const article = parent?.article ?? noeud('article', { classe: aLaMain ? 'message assistant a-la-main' : 'message assistant', 'aria-label': aLaMain ? 'Création lancée à la main' : 'Réponse du modèle' }),
      // Les maquettes qu'elle montre (chat/apercu/) : un bloc par fichier, là où elle l'a montré en dernier.
      maquettes = parent?.maquettes ?? state.maquettes.deReponse({ conversation: talkId, poser: bloc => trace.seule.before(bloc) }),
      trace = parent?.trace ?? traceDeReponse({ nom, outils: { ...outilsDeTrace(talkId), maquettes: maquettes.dire } }),
      body = noeud('div', { classe: 'message-body' }),
      note = noeud('div', { classe: 'message-note' }),
      // The cards of a step go under its words (17/11: a video proposed after a reference was read stood above the text
      // that proposed it). A later step of the turn takes the grid of the turn while it is empty, moved under its words;
      // a grid of its own once that one holds a card.
      generations = parent && !parent.generations.children?.length ? parent.generations : placeVide();
    if (!parent) {
      article.append(...(aLaMain ? [] : [trace.tete]), trace.bloc, trace.seule);
      // L'événement `memoire` du fil retrouve la trace d'une réponse par son article.
      article.trace = trace;
      state.remises?.suit(article, trace);
      (host ?? $('messages')).append(article);
    }
    trace.seule.before(body, note, generations);
    return { article, trace, maquettes, body, note, generations, placer: bloc => trace.seule.before(bloc) };
  }
  /**
   * The last message of the conversation shown that has not left: put back in the message box
   * (« Annuler le message en attente », a send that failed before any answer, « Modifier », a conversation
   * opened again). Said by a quiet line where its thread ends (0.6.103): one of that message alone looked
   * like a new conversation, the welcome back, left out of « Reprendre », a click on it in the fil doing
   * nothing. `called`: chosen again in the fil, the line shows it is that one. Whether it waits.
   */
  function unsentNote({ called = false } = {}) {
    const thread = dropUnsentNote(),
      waiting = Boolean(state.conversationId && pasParti(state.archiveSnapshot, state.messages));
    if (waiting)
      thread.append(
        noeud('p', {
          classe: 'note-du-fil pas-parti' + (called ? ' appelee' : ''),
          texte: 'Votre dernier message attend dans la saisie : il n’est pas encore parti.',
        }),
      );
    $('welcome').hidden = state.messages.length > 0 || waiting;
    return waiting;
  }
  /** That line out of the thread (the message sent at last); the thread. */
  function dropUnsentNote() {
    const thread = $('messages');
    for (const line of [...(thread.children ?? [])].filter(child => child.classList?.contains?.('pas-parti'))) line.remove();
    return thread;
  }
  /** Une réponse d'un sous-agent dans sa conversation : comme celles d'Axolithe, à son nom. */
  function reponseDuSousAgent(host, parent, name) {
    const view = assistantMessage(parent, { host, nom: name });
    view.article.setAttribute('aria-label', `Réponse du sous-agent ${name}`);
    return view;
  }
  return {
    scrollToBottom, renderText, userMessage, turnActions, dossierDuProjet, assistantMessage, unsentNote, dropUnsentNote,
    reponseDuSousAgent,
  };
}
