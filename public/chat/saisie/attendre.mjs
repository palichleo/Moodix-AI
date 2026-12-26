/**
 * Un message écrit pendant une réponse attend au serveur, qui en lance une autre avec lui : la page la suit.
 */
import { thinkingLevel } from '../../model-choice.mjs';
import { texteDe as texteEnAttente } from '../attente.mjs';
import { textesColles } from './colles.mjs';

export function messagesQuiAttendent(axolithe) {
  const {
    $, state, api, notice, tourVivant, turnOf, updateControls, holderOf, remettreDansLaSaisie, answering, shownHere,
    readAgain, asideOf, userMessage, messagesOf,
  } = axolithe;
  /** (21/12) Un message peut-il attendre au serveur ? Axolithe répond ici (le serveur conduit), rien n'est proposé. */
  function peutAttendre() {
    return Boolean(reponseQuiPrend() && $('prompt').value.trim());
  }
  /** Axolithe répond ici et prend un message de plus, écrit ou dicté (ses mots pas encore là). */
  function reponseQuiPrend() {
    const ici = state.conversationId;
    return Boolean(
      ici &&
        // (21/12) Le registre des tours, à la place de state.serverTurns : son tour au serveur.
        turnOf(ici)?.atServer &&
        !state.studio?.proposing?.() &&
        // (À une question, vos mots répondent seuls ; ce qui est joint reste dans la saisie, pour le message d'après.)
        (state.demandes.question()?.saisie.mots || (!state.images.length && !state.videos.length)),
    );
  }
  /**
   * Vos mots, pour toute réponse à la question qui tient la place de la saisie (« Continuer ? », deux prises) : ils attendent au serveur
   * comme tout message écrit pendant une réponse, puis la question reçoit la sienne. Le modèle les lit avant d'aller plus loin.
   */
  async function repondreEnMots(question) {
    const text = $('prompt').value.trim(),
      sousAgent = state.vueSousAgent?.ouverte(),
      pourAxolithe = !sousAgent && state.demandes.enCours()?.demande.fond;
    if (!text) return;
    question.occuper(true);
    // (La vue d'un sous-agent ouverte : ils sont pour lui. Refusés, ils sont encore dans la saisie.)
    const partis = sousAgent ? (await state.vueSousAgent.envoyer(text), $('prompt').value.trim() !== text) : (await mettreEnAttente()) === true;
    if (partis && !pourAxolithe) question.enMots();
    else question.occuper(false);
  }
  /** (21/12) Le message de la saisie mis en attente au serveur : sa pastille au-dessus de la saisie, la saisie vidée. Vrai : il y attend. */
  async function mettreEnAttente() {
    const talkId = state.conversationId,
      tour = turnOf(talkId),
      film = state.view !== 'studio',
      instructions = state.conversationInstructions ?? '',
      text = $('prompt').value.trim(),
      colle = axolithe.colles?.prendre($('prompt').value, text) ?? [],
      message = { role: 'user', content: text, ...(colle.length ? { colle } : {}) },
      remettre = () => remettreDansLaSaisie(talkId, { text, colles: textesColles(text, colle) });
    // Vidée tout de suite : « Entrée » une deuxième fois n'envoie rien de plus.
    $('prompt').value = '';
    updateControls();
    // Le message d'avant n'est pas encore au serveur : celui-ci passerait devant lui.
    if (tour?.aPartir) await Promise.race([tour.recu, tour.ended]);
    // Arrêtée, ou finie sans être partie : il n'attend pas avec elle, il part juste après elle.
    if (tour?.controller.signal.aborted || (tour?.aPartir && turnOf(talkId) !== tour)) return envoyerApres(tour, talkId, text, colle, remettre);
    let lu;
    try {
      lu = await (
        await api('tours', {
          conversationId: talkId,
          project: holderOf(talkId).projectId || state.projectId || 'inbox',
          message,
          ...(film ? { film: true } : {}),
          thinking: thinkingLevel(state.thinking),
          instructions,
        })
      ).json();
    } catch (error) {
      remettre();
      return notice(error.message);
    }
    if (lu?.enAttente) state.arrivees.ajouter(lu.enAttente);
    // La réponse a fini entre-temps : ce message en commence une, suivie comme celles que des messages en attente
    // relancent.
    else if (lu?.id) {
      state.arrivees.ajouter({ id: `tour-${lu.id}`, conversationId: talkId, message });
      // (21/12) Son tour encore là (il finit) : il la suit à sa fin. La réponse d'une autre conversation ne compte pas.
      if (!answering(talkId)) void suivreLaSuite(talkId);
    }
    updateControls();
    return Boolean(lu?.enAttente);
  }
  /**
   * Écrit juste après « Arrêter » : le message part dès que la réponse de `tour` a fini, seul (ce qu'elle rend à la saisie y
   * reste). Une autre conversation ouverte entre-temps : il attend dans la saisie de la sienne.
   */
  async function envoyerApres(tour, talkId, text, colle, remettre) {
    await tour.ended;
    await tour.relue;
    const libre = () => shownHere(talkId) && !answering(talkId);
    // (Le serveur se dit libre juste après elle. Retenu plus longtemps par autre chose, le message ne partirait pas.)
    for (let essai = 0; essai < 20 && libre() && state.sendHeld; essai++) await new Promise(fin => setTimeout(fin, 150));
    if (!libre() || state.sendHeld) return remettre();
    await axolithe.sendMessage({ preventDefault() {}, answer: text, colle });
  }
  /**
   * (21/12) Une réponse finie avec des messages en attente : le serveur en lance une nouvelle avec eux. Ils quittent leur
   * pastille et rejoignent la conversation, et la réponse est suivie ici. Arrêtée ou en échec, rien n'est relancé : ils
   * attendent encore.
   */
  async function suivreLaSuite(talkId) {
    let live = null;
    for (let essai = 0; essai < 10 && !live; essai++) {
      live = await tourVivant(api, talkId);
      if (!live) await new Promise(fin => setTimeout(fin, 200));
    }
    if (!live) {
      await state.arrivees.charger(talkId);
      // (23/12) Plus aucun n'attend : leur réponse, brève, a fini avant d'être trouvée. La conversation est relue avec elle.
      if (!state.arrivees.de(talkId).length) await readAgain(talkId, { dit: false, dessinee: false });
      return;
    }
    const partis = state.arrivees.tousPartis(talkId);
    // (21/12) Dans la page de sa conversation, montrée ou mise de côté (une autre répond peut-être à l'écran).
    if (shownHere(talkId) || asideOf(talkId))
      for (const arrivee of partis) userMessage(texteEnAttente(arrivee.message), [], [], messagesOf(talkId));
    await axolithe.followServerTurn(talkId, live);
  }
  /**
   * (23/12) Une réponse qu'aucun message n'a lancée : la suite d'une création (« une image, puis sa vidéo », un message écrit entre les
   * deux), ou Axolithe qui reprend la parole (une lecture finie, le dernier de ses agents en fond). Elle est suivie dès qu'elle se montre,
   * une fois finie la réponse que cette page suit.
   */
  async function suivreLaReponseQuiVientSeule(id) {
    while (answering(id)) await turnOf(id).ended;
    if (state.saveHistory) return readAgain(id, { dit: false });
    const live = shownHere(id) && (await tourVivant(api, id));
    if (live && !answering(id)) await axolithe.followServerTurn(id, live);
  }
  return { peutAttendre, reponseQuiPrend, repondreEnMots, mettreEnAttente, suivreLaSuite, suivreLaReponseQuiVientSeule };
}
