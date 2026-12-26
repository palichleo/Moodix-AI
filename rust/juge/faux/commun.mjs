// Ce que les faux moteurs partagent.

/**
 * Le faux moteur s'arrête quand son parent (le relais) disparaît : un serveur qui tue le relais (Windows ne tue
 * pas les enfants avec lui) ne laisse aucun faux moteur derrière lui.
 */
export function surveillerParent() {
  const parent = process.ppid;
  setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch (erreur) {
      if (erreur.code !== 'EPERM') process.exit(0);
    }
  }, 300).unref();
}

/**
 * Ce que le faux modèle joue, lu dans les mots de l'utilisateur (la boucle de l'agent, rust/juge/boucle.mjs) :
 * `{{appel:nom:{json}}}` le fait appeler cet outil s'il lui est offert, `{{appelxN:…}}` N fois de suite (chaque refus
 * renvoyé appelle encore) ; après le résultat d'un outil, il dit l'avoir lu. `{{puis:nom:prompt}}`, plus haut dans la
 * conversation : ce qu'il appelle quand le serveur lui dit que la création d'avant est finie (`conduite::suite`). Sans
 * marque : sa réponse habituelle.
 */
export function script(corps) {
  const messages = Array.isArray(corps.messages) ? corps.messages : [];
  const mots = message =>
    typeof message?.content === 'string'
      ? message.content
      : (message?.content ?? []).filter(part => part?.type === 'text').map(part => part.text).join('\n');
  const offerts = () => (corps.tools ?? []).map(outil => outil?.function?.name);
  const rang = messages.findLastIndex(message => message?.role === 'user' && !/^(Copie|Planche|Référence)/.test(mots(message)));
  const dit = rang >= 0 ? mots(messages[rang]) : '';
  const puis = messages.map(mots).join('\n').match(/\{\{puis:([a-z_]+):([^{}]*)\}\}/),
    note = rang === messages.length - 1 && dit.startsWith('<axolithe_interface>');
  // La note cite la demande, marques comprises : elles ont déjà servi.
  if (note) return puis && offerts().includes(puis[1]) ? { appel: { nom: puis[1], arguments: JSON.stringify({ prompt: puis[2] }) } } : {};
  const marque = /\{\{appel(?:x(\d+))?:([a-z_]+):(\{.*\})\}\}/s.exec(dit);
  const resultats = messages.slice(rang + 1).filter(message => message?.role === 'tool').length;
  if (marque && offerts().includes(marque[2]) && resultats < Number(marque[1] ?? 1))
    return { appel: { nom: marque[2], arguments: marque[3] } };
  if (messages.at(-1)?.role === 'tool') return { texte: 'Résultat lu : ' + String(messages.at(-1).content).slice(0, 60) };
  // Le passage qui écrit un film (rust/juge/coupures.mjs) : `FILM-JUGE:n:mot:fin`, n plans dont le texte commence par
  // `mot`, un toutes les 400 ms ; `fin` : entier, coupe (la réponse s'arrête net), casse (un plan mal écrit), vide.
  const film = /FILM-JUGE:(\d+):([^:\s]+):([a-z]+)/.exec(dit);
  if (film) return { film: { plans: Number(film[1]), mot: film[2], fin: film[3] } };
  const lent = /\{\{lent:(\d+)\}\}/.exec(dit);
  if (lent) return { lent: Number(lent[1]) };
  return {};
}
