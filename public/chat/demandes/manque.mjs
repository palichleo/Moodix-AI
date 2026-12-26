/**
 * Un modèle ou un fichier qui manque à une création : ce qu'Axolithe en dit, sous les mots de sa réponse, et de quoi le télécharger
 * (missing-file.mjs). Le fichier là, la demande repart.
 */
import { noeud } from '../../composants/noeud.mjs';
import { leavingQuestion } from '../../detached-takes.mjs';
import { missingFileCard } from '../../missing-file.mjs';
import { lastExchange } from '../../transcript.mjs';
import { savedUser } from '../fil/relire.mjs';

// What the request was for, in the sentence of a missing file (53).
const MISSING_FOR = {
  create_image: 'Pour créer cette image',
  create_video: 'Pour tourner ce plan',
  extend_video: 'Pour prolonger ce plan',
  replace_character: 'Pour remplacer un personnage',
  create_audio: 'Pour composer ce son',
  create_sound: 'Pour créer ce son',
  upscale: 'Pour cet upscale',
  interpolate: 'Pour rendre la vidéo plus fluide',
};

export function modelesManquants(axolithe) {
  const {
    $, state, api, notice, scrollToBottom, busyHere, asideAtStake, takeBack, renderAttachments, updateControls, openSettings,
    openCloudLit,
  } = axolithe;
  /**
   * A request whose workflow lacks a file (etats-maquette.md, 53): the sentence of Axolithe (written by
   * the application, which knows the file), then the card that downloads it. The file there, the
   * same message is sent again, if it is still the last one of this conversation and nothing runs.
   */
  function missingFile(view, request, history, conversationId = state.conversationId) {
    const place = noeud('div', { classe: 'manque' });
    view.generations.after(place);
    // (`conversationId`: the one of the turn, 0.6.87; the one shown when the answer came, which the
    // user may have left meanwhile, said « Ouvrez la conversation de cette demande » back in it.)
    const many = request.missing.files.length > 1,
      // (0.6.479) Its files all here on a new installation: the engine of generation alone is missing.
      lacks = request.missing.files.length ? (many ? 'des fichiers' : 'un fichier') : 'le moteur de génération d’Axolithe',
      sentence =
        `${MISSING_FOR[request.tool] ?? 'Pour cette création'}, il me faut ${request.workflowName}, et il lui manque ` +
        `${lacks}. Dès qu’${many ? 'ils sont' : 'il est'} là, je reprends votre demande.`,
      original = history.findLast(message => message.role === 'user' && !message.internal),
      asked = JSON.stringify(original?.content ?? '');
    place.append(noeud('p', { classe: 'manque-dit', texte: sentence }));
    missingFileCard({
      host: place,
      request,
      api,
      onAccount: ouvrirMonCompte,
      // The conversation has not moved: the message goes again by itself. Written in meanwhile (or
      // something running, or a draft in the box): the card offers to take the request up again.
      onReady: () => {
        // (0.6.475) The file there: the Studio and the Bobine read their models again, as when the settings close (the
        // list of the Bobine said it missing until the next reading of the Studio).
        state.studio?.invalidate?.({ tools: true });
        const index = lastExchange(state.messages);
        if (state.conversationId !== conversationId || index < 0 || JSON.stringify(state.messages[index].content) !== asked)
          return false;
        // (21/12) La réponse d'une autre conversation ne la retient pas (busyHere), comme pour « Régénérer ».
        if (busyHere() || state.preparing || state.status.toolJob) return false;
        if ($('prompt').value.trim() || state.images.length || state.videos.length) return false;
        // Not by itself when it would cost the conversation set aside (0.6.90): the card offers it, the
        // question comes with the user's click.
        if (asideAtStake()) return false;
        // Nor when takes would leave with its exchange (0.6.99): never taken away by itself. The card
        // offers « Reprendre la demande », which sends it as a new message.
        if (leavingQuestion(state.messages.slice(index + 1))) return false;
        // Ni quand des fichiers changés par sa réponse ne pourraient plus être remis.
        if (state.remises.retient(index)) return false;
        void takeBack(true);
        return true;
      },
      // « Reprendre la demande »: the same message, sent as a new one.
      onResume: () => {
        if (state.conversationId !== conversationId) return notice('Ouvrez la conversation de cette demande.');
        if (busyHere() || state.preparing || state.status.toolJob)
          return notice('Attendez la fin de la réponse ou de la génération en cours.');
        if ($('prompt').value.trim() || state.images.length || state.videos.length)
          return notice('Envoyez ou effacez d’abord le message en cours d’écriture.');
        const draft = savedUser(original);
        $('prompt').value = draft.text;
        state.images = [...draft.images];
        state.videos = [...draft.videos];
        renderAttachments();
        updateControls();
        $('chat-form').requestSubmit();
      },
    });
    scrollToBottom();
  }
  /** Une création que vous lancez d'une prise du Chat, et dont le modèle n'est pas sur cet ordinateur : de quoi le télécharger. */
  function modeleQuiManque(place, request) {
    const zone = noeud('div', { classe: 'manque' });
    place.after(zone);
    missingFileCard({ host: zone, request, api, onAccount: ouvrirMonCompte, onReady: () => (state.studio?.invalidate?.({ tools: true }), true), onResume: () => zone.remove() });
  }
  /** Le compte que demande un modèle à accès réservé : Paramètres › Cloud, Hugging Face allumé. */
  function ouvrirMonCompte(why) {
    openSettings();
    openCloudLit('huggingface', why);
  }
  return { missingFile, modeleQuiManque };
}
