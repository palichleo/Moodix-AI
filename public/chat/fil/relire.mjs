/**
 * Une conversation relue : ses messages dessinés tels qu'ils sont gardés, chacun à sa place.
 */
import { splitVideos } from '../../chat-videos.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { placeDuFil, remettreLaPlace } from '../../fenetre/reprise.mjs';
import { rangDe } from '../../memoire/fil.mjs';
import { textesColles } from '../saisie/colles.mjs';
import { imageReference } from '../../reference-tokens.mjs';
import { aboutTakes, callNote, isCreation, ouvreUnTour, spokenText, STUDIO_LINE } from '../../transcript.mjs';
import { estUneLecture } from '../lectures.mjs';
import { estUnSousAgent, resultatDe } from '../sous-agents.mjs';
import { tourGarde } from '../trace/appels.mjs';

export function savedUser(message) {
  // Ce qui y avait été collé, lu sur son texte tel qu'il est gardé : « Modifier » le remet dans la saisie.
  const colles = brut => (message.colle?.length ? { colles: textesColles(brut, message.colle) } : {});
  if (typeof message.content === 'string') return { ...splitVideos(message.content), images: [], ...colles(message.content) };
  const texte = message.content
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('\n')
    // What userContent writes for pictures alone, for the model (0.6.338): read back as words of the user,
    // it was in the bubble that showed the picture alone, and in the box after « Modifier ».
    .replace(/^Décris les images\.$/, '');
  return {
    ...splitVideos(texte),
    ...colles(texte),
    images: message.content
      .filter(part => part.type === 'image_url')
      .map((part, index) => ({
        name: `Image enregistrée ${index + 1}`,
        ...imageReference(part),
        ...(part.image_url?.url ? { url: part.image_url.url } : {}),
        ...(part.file ? { file: part.file, view: part.view } : {}),
      })),
  };
}
/** Les appels dont la création se fait encore dans cette réponse, ou attend votre accord : son tour montre leur cadre. */
const quiSeFont = tour => [tour?.creation?.call?.id, tour?.attente?.call?.id].filter(Boolean);
/** La ligne interne d'une création lancée à la main (le Studio, la bobine, les boutons d'une prise). */
const lanceeALaMain = message => Boolean(message?.internal) && typeof message.content === 'string' && STUDIO_LINE.test(message.content);

export function relecture(axolithe) {
  const {
    $, state, node, userMessage, assistantMessage, renderText, shownHere, turnActions, unsentNote, scrollToBottom,
  } = axolithe;
  /**
   * Les messages d'une conversation, tels que la page les relit ; `live` : le tour que le serveur y conduit encore. Rend la vue
   * de chaque message d'Axolithe, par sa place dans `messages`.
   */
  function renderTranscript(messages, incomplete = false, { live = null } = {}) {
    const views = new Map(),
      enCours = quiSeFont(live),
      demande = messages.findLastIndex(ouvreUnTour);
    let reply = null,
      lectures = [];
    /** Un autre message suit la réponse : les lectures qu'elle a lancées sont sous ses mots. */
    const laisser = () => {
      for (const bloc of lectures) reply?.placer(bloc);
      lectures = [];
      reply = null;
    };
    for (const [index, message] of messages.entries()) {
      try {
        // Lancée à la main (la ligne interne « Studio · … » juste avant) : elle ne continue pas la réponse d'au-dessus.
        const aLaMain = message.role === 'assistant' && lanceeALaMain(messages[index - 1]);
        if (aLaMain) laisser();
        // Le plan d'un film montré plus haut : il y est déjà.
        if (aLaMain && state.films.aSaPrise(state.conversationId, messages[index - 1])) continue;
        // La suite d'une création, un avis qui a rappelé Axolithe : une réponse à part, sous celle au message écrit entre-temps.
        if (message.internal && ouvreUnTour(message)) laisser();
        if (message.internal || message.role === 'tool') continue;
        if (message.role === 'user') {
          laisser();
          const user = savedUser(message);
          userMessage(user.text, user.images, user.videos);
        } else {
          const view = assistantMessage(reply, { aLaMain });
          // Tout ce que la conversation garde de ce tour : sa ligne et sa trace, telles qu'elles étaient à sa fin.
          if (!reply) {
            view.trace.relire(tourGarde(messages, index));
            // La place du message auquel elle répond : c'est par elle que ses souvenirs la retrouvent.
            view.trace.situer?.(rangDe(messages, messages.findLastIndex((autre, i) => i < index && ouvreUnTour(autre, i, messages))));
          }
          reply = view;
          views.set(index, view);
          // A call the model wrote as text is not shown, as while a reply arrives.
          const text = spokenText(message.content),
            creation = message.tool_calls?.find(isCreation),
            // (21/12) Ses sous-agents, là où il les a lancés (chat/sous-agents.mjs) : leurs blocs le disent, pas de ligne en plus.
            tasks = (message.tool_calls ?? []).filter(estUnSousAgent);
          if (text) renderText(view.body, text);
          else if (message.tool_calls?.length) {
            const told = creation || tasks.length ? '' : callNote(message.tool_calls[0], messages[index + 1]);
            view.body.replaceChildren(...(told ? [node('div', 'message-step', told)] : []));
          } else
            view.body.textContent = message.content
              ? 'Le modèle a écrit un appel d’outil au lieu de le lancer : rien n’a été généré.'
              : 'Aucune réponse finale reçue.';
          // The takes it names, small under its words.
          if (text) axolithe.citedTakes.show(view, text);
          if (creation)
            relireLaCreation({
              view,
              text,
              appel: creation,
              resultat: messages[index + 1],
              vivante: Boolean(live) && index > demande,
              enCours: enCours.includes(creation.id),
            });
          // Leur état dans le résultat de chaque appel, puis ce qu'ils ont écrit en route.
          if (tasks.length)
            state.sousAgents?.depuisLesAppels({
              view,
              talkId: state.conversationId,
              vivante: Boolean(live) && index > demande,
              appels: tasks.map(call => ({ appel: call, resultat: resultatDe(messages, call) })),
            });
          for (const call of (message.tool_calls ?? []).filter(estUneLecture)) {
            const bloc = state.lectures?.deLAppel(state.conversationId, messages.find(other => other?.role === 'tool' && other.tool_call_id === call.id));
            if (bloc) lectures.push(bloc);
          }
          // Ses maquettes, après les mots du message qui les a montrées, comme pendant la réponse.
          for (const appel of message.tool_calls ?? []) view.maquettes.placer(appel.id);
          if (incomplete && index === messages.length - 1) view.note.textContent = 'Réponse partielle restaurée.';
        }
      } catch (error) {
        // Un message qui ne se dessine pas n'emporte pas les suivants : son texte tel quel, l'erreur dans la console.
        console.error(error);
        texteTelQuel(message, views.get(index));
      }
    }
    // (La réponse s'écrit encore : elles restent sous les mots qui viennent.)
    if (live) reply?.article.append(...lectures);
    else laisser();
    return views;
  }
  /** Le texte de `message`, sans rien en faire : à la place de ce qui n'a pas pu se dessiner (`vue` : sa réponse, commencée). */
  function texteTelQuel(message, vue) {
    const texte = Array.isArray(message.content) ? message.content.map(part => part?.text ?? '').join('\n').trim() : String(message.content ?? '');
    if (vue) {
      // Ses mots déjà dessinés restent : c'est ce qui les suit qui a échoué.
      if (!vue.body.textContent) vue.body.append(node('div', 'message-brut', texte));
      return;
    }
    const article = node('article', message.role === 'user' ? 'message user' : 'message assistant');
    article.append(node('div', 'message-body message-brut', texte));
    $('messages').append(article);
  }
  /**
   * Ce que `appel` a donné, sous les mots de sa réponse : un film, une création, ou ce qu'Axolithe a demandé de vos prises.
   * `vivante` : la réponse se fait encore ; `enCours` : cette création aussi, que son tour montre (d'une série, ici, les
   * prises déjà faites).
   */
  function relireLaCreation({ view, text, appel, resultat, vivante, enCours }) {
    const talkId = state.conversationId;
    if (state.films.relire({ view, talkId, appel, resultat, vivante })) return;
    const montree = !aboutTakes(appel) && state.creations.relire({ view, talkId, appel, resultat, vivante: enCours });
    if (montree || enCours) return;
    let question = '';
    try {
      // (0.6.552) A question of Axolithe answered by the next message: said in its message, as it was.
      question = JSON.parse(resultat?.content ?? '').question ?? '';
    } catch {}
    const dit = callNote(appel, resultat);
    if (!text) view.body.replaceChildren(...(question || dit ? [node('div', question ? 'text-block' : 'message-step', question || dit)] : []));
    else if (dit && aboutTakes(appel)) view.placer(noeud('p', { classe: 'message-note', texte: dit }));
  }
  /**
   * The conversation shown, drawn again from its messages (a result written meanwhile): its views by place. `live` : le tour que
   * le serveur y conduit encore.
   */
  function rerender(id, { live = null } = {}) {
    if (!shownHere(id)) return null;
    // Remonté dans le fil, ce qu'on y lit reste sous les yeux.
    const place = placeDuFil($('chat-area'), $('messages'), state.stickToBottom);
    $('messages').replaceChildren();
    axolithe.citedTakes.forget();
    const views = renderTranscript(state.messages, false, { live });
    turnActions();
    // (Its message unsent said where the thread ends, 0.6.103.)
    unsentNote();
    if (!live) axolithe.sansReponse(id);
    if (!remettreLaPlace($('chat-area'), $('messages'), place)) scrollToBottom();
    return views;
  }
  return { renderTranscript, rerender };
}
