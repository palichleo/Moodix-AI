/**
 * Ce que Moodix AI a le droit de faire seul (les Autorisations), tel que le serveur le garde.
 */
export function reglagesDeLAgent(moodix) {
  const { state, api, notice } = moodix;
  /** Ce que le serveur dit de l'agent : les Paramètres et le petit chat du Studio le suivent. */
  function agentChanged(vue) {
    if (!vue) return;
    state.agent = vue;
    // Agent seul : le petit chat du Studio dit que Moodix AI ne peut pas créer (chat/saisie.css).
    document.body.toggleAttribute('data-agent-only', vue.agent === true && vue.creation === false);
    state.autorisations?.peindre();
  }
  async function changeAgent(body) {
    try {
      agentChanged(await (await api('agent/settings', { ...body, project: state.projectId || 'inbox' })).json());
      void state.workspace.lire();
    } catch (error) {
      notice(error.message);
      state.autorisations?.peindre();
    }
  }
  /**
   * (21/12, les Autorisations) Ce que Moodix AI lance seul sur cet ordinateur : un seul niveau pour les images et les
   * vidéos, « Tout autoriser » quand le serveur garde les deux à vrai (il les garde toujours égales), sinon « Toujours
   * demander ». Réglé dans Paramètres › Moodix AI, onglet Création, et par « Lancer directement » d'une demande.
   */
  function creationLocaleSeule() {
    return state.generation?.autoAllow === true && state.generation?.autoAllowVideos === true;
  }
  /** Le niveau changé : gardé par le serveur ; il compte dès la création suivante, n'arrête jamais ce qui tourne. */
  async function setCreationLocale(niveau) {
    try {
      const saved = await (await api('auto-launch', { niveau })).json();
      if (saved.generation) state.generation = saved.generation;
    } catch (error) {
      notice(error.message);
    }
    state.autorisations?.peindre?.();
  }
  return { agentChanged, changeAgent, creationLocaleSeule, setCreationLocale };
}
