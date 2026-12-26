/**
 * Ce que la page garde pour elle-même quand Axolithe redémarre (une mise à jour, « Redémarrer »), et ce qu'elle reprend au
 * retour : la promesse « tout ce que vous faites est enregistré ». La conversation ouverte et son brouillon sont tenus par
 * conversations/restaurer.mjs (`sessionOfPage`) ; ici, les brouillons des autres conversations et l'endroit où l'utilisateur en était.
 */
import { direSiVide } from '../chat/vide.mjs';

/** Les images d'une saisie, sans le fichier d'où elles viennent : il ne s'écrit pas. */
const sansFichier = images => (images ?? []).map(({ source, ...image }) => image);
const dit = (conversationId, projectId, { text = '', images = [], videos = [] } = {}) => ({
  conversationId,
  projectId,
  prompt: text,
  images: sansFichier(images),
  videos,
});

/**
 * Les brouillons des conversations qui ne sont pas à l'écran. `laisses` : ceux des conversations quittées, par leur
 * identifiant, ou par `new:<projet>` pour une nouvelle ; `aCote` : les conversations mises de côté.
 */
export function brouillonsAilleurs(laisses = new Map(), aCote = []) {
  const vide = ({ prompt, images, videos }) => !prompt.trim() && !images.length && !videos.length;
  return [
    ...[...laisses].map(([cle, brouillon]) =>
      cle.startsWith('new:') ? dit(null, cle.slice(4), brouillon) : dit(cle, 'inbox', brouillon),
    ),
    ...aCote.map(kept => dit(kept.conversationId, kept.projectId || 'inbox', kept.draft)),
  ].filter(brouillon => !vide(brouillon));
}
/** Les mêmes, de retour là où app.js les cherche (`state.draftsLeft`). */
export const brouillonsDeRetour = (brouillons = []) =>
  new Map(
    brouillons.map(({ conversationId, projectId, prompt, images, videos }) => [
      conversationId || `new:${projectId}`,
      { text: prompt, images: images ?? [], videos: videos ?? [] },
    ]),
  );

/**
 * L'endroit du fil où l'on lit : le message en haut de la zone et de combien il dépasse. La hauteur de ce qui est
 * au-dessus change au retour (les images arrivent l'une après l'autre), pas le message lu.
 */
export function placeDuFil(zone, messages, colle) {
  if (colle || !zone.clientHeight) return { colle: true };
  const haut = zone.getBoundingClientRect().top,
    rang = [...messages.children].findIndex(message => message.getBoundingClientRect().bottom > haut + 1);
  return rang < 0 ? { colle: true } : { colle: false, rang, ecart: Math.round(messages.children[rang].getBoundingClientRect().top - haut) };
}
/** Y revenir, et y rester tant que la page se remplit ; le premier geste de l'utilisateur rend la main. */
export function remettreLaPlace(zone, messages, place, { duree = 4000 } = {}) {
  const message = messages.children[place?.rang];
  if (!message || place.colle) return false;
  direSiVide(messages);
  const poser = () => {
    // (Le fil redessiné entre-temps : sa place est celle d'un autre.)
    if (!message.isConnected) return finir();
    const ecart = message.getBoundingClientRect().top - zone.getBoundingClientRect().top - place.ecart;
    if (Math.abs(ecart) > 1) zone.scrollTo({ top: zone.scrollTop + ecart, behavior: 'instant' });
  };
  poser();
  const suit = new ResizeObserver(poser),
    gestes = ['wheel', 'pointerdown', 'touchstart', 'keydown'],
    finir = () => {
      suit.disconnect();
      clearTimeout(fin);
      for (const geste of gestes) zone.removeEventListener(geste, finir);
    },
    fin = setTimeout(finir, duree);
  for (const geste of gestes) zone.addEventListener(geste, finir, { passive: true });
  suit.observe(messages);
  return true;
}

/** Une session sans répéter la fin de son archive : seulement ce que ses messages ne disent pas. */
export function compactSession(session) {
  const snapshot = session.archiveSnapshot;
  if (
    !snapshot?.messages ||
    snapshot.messages.length < session.messages.length ||
    !session.messages.every(
      (message, index) =>
        snapshot.messages[index] === message || JSON.stringify(snapshot.messages[index]) === JSON.stringify(message),
    )
  )
    return session;
  return {
    ...session,
    archiveSnapshot: { incomplete: snapshot.incomplete, tail: snapshot.messages.slice(session.messages.length) },
  };
}
