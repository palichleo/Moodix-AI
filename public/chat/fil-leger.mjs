/**
 * Une longue conversation, sans que tous ses messages pèsent : ceux qui sont loin de l'écran ne sont ni calculés ni dessinés
 * (fil.css, `content-visibility`). Le navigateur ne connaît pas la hauteur d'un message jamais dessiné : ils sont donc
 * mesurés une fois, par petits groupes, quand la page n'a plus rien à faire. Leur hauteur retenue, la barre de défilement,
 * les chapitres et l'endroit où l'on lit sont exactement ceux d'une conversation entièrement dessinée.
 */
export const GROUPE = 8;
const REPOS = 250;

export function filLeger({ messages, view = globalThis }) {
  const connus = new WeakSet();
  let largeur = 0,
    groupe = [],
    attente = 0;

  const aMesurer = () => [...messages.children].filter(message => message.classList.contains('message') && !connus.has(message));
  function bientot() {
    view.clearTimeout(attente);
    attente = view.setTimeout(mesurer, REPOS);
  }
  /** Un groupe par image : dessiné une fois, il redevient léger, sa hauteur retenue par le navigateur. */
  function mesurer() {
    view.clearTimeout(attente);
    for (const message of groupe) message.classList.remove('se-mesure');
    // Page cachée, ou autre vue : rien ne se dessine, rien ne se mesure. Le retour (sa taille change) la reprend.
    if (view.document.hidden || !messages.clientWidth) return void (groupe = []);
    // Les derniers d'abord : c'est vers eux qu'on remonte.
    groupe = aMesurer().slice(-GROUPE);
    if (!groupe.length) return;
    for (const message of groupe) {
      connus.add(message);
      message.classList.add('se-mesure');
    }
    // (La hauteur est retenue à la fin de l'image où il est dessiné.)
    view.requestAnimationFrame(() => view.requestAnimationFrame(mesurer));
  }
  if (view.MutationObserver) new view.MutationObserver(bientot).observe(messages, { childList: true });
  if (view.ResizeObserver)
    new view.ResizeObserver(() => {
      // Une autre largeur : les lignes se coupent ailleurs, toutes les hauteurs changent.
      const ici = messages.clientWidth;
      if (ici && ici !== largeur) {
        if (largeur) for (const message of messages.children) connus.delete(message);
        largeur = ici;
      }
      if (ici && !groupe.length) bientot();
    }).observe(messages);
  view.document.addEventListener?.('visibilitychange', bientot);
  bientot();
  return {
    reste: () => aMesurer().length,
    /** Ce qui est dans ce message a changé de taille depuis sa mesure (des formules dessinées après lui). */
    remesurer(message) {
      if (connus.delete(message) && !groupe.length) bientot();
    },
  };
}
