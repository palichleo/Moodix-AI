/**
 * Les messages en attente : ce que vous écrivez pendant qu'Axolithe répond attend au serveur, et part avant la prochaine
 * réponse du modèle, même en plein travail. Chacun est une bulle grise au bout du fil. Modifier le reprend dans la
 * saisie, Retirer l'enlève. Parti au modèle, il rejoint la conversation ; la réponse interrompue par vous, il revient
 * dans la saisie (`rendre`).
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';

/** Le texte d'un message : son contenu, ou ses parties de texte. */
export function texteDe(message) {
  const contenu = message?.content;
  if (typeof contenu === 'string') return contenu;
  if (!Array.isArray(contenu)) return '';
  return contenu
    .filter(partie => partie?.type === 'text')
    .map(partie => partie.text ?? '')
    .join('\n');
}
/**
 * Des messages en attente partis pendant le travail rejoignent la conversation, dans `hote` (`dire(texte)` les y dessine,
 * au bout). Axolithe n'a encore rien gardé dans son bloc `view` : au-dessus de lui. Sinon (`coupe`), dessous, et ce qu'il
 * écrit ensuite va sous eux : un bloc neuf, que `suivant()` fait, rendu.
 */
export function poserLesLivres(hote, { view, arrivees, coupe }, dire, suivant) {
  const articles = arrivees.map(arrivee => dire(texteDe(arrivee.message))),
    neuf = coupe ? suivant() : null;
  if (view?.article?.parentNode !== hote) return neuf;
  if (coupe) view.article.after(...articles, neuf.article);
  else for (const article of articles) view.article.before(article);
  return neuf;
}
/** Celui d'une réponse déjà lancée au serveur : il n'est plus dans la boîte, il rejoint la conversation dans un instant. */
const dejaParti = arrivee => String(arrivee.id).startsWith('tour-');

/**
 * `racine` : l'élément au bout du fil ; `api(chemin, corps?)` comme la page ; `montree(conversationId)` : la conversation
 * est à l'écran ; `reprendre(message, conversationId)` : la page le remet dans la saisie ; `saisir()` : le clavier
 * retourne à la saisie ; `quandChange()` : le fil a grandi ou rétréci.
 */
export function messagesEnAttente({ racine, api, montree = () => true, reprendre, saisir = () => {}, notice = () => {}, quandChange = () => {} }) {
  /** Ceux qu'on connaît : `{id, conversationId, message}`, dans l'ordre où ils ont été écrits. */
  let liste = [],
    // Le serveur répond : pas deux gestes à la fois.
    occupe = false,
    dessinees = '';
  racine.hidden = true;

  /** Redessinées seulement quand il y a de quoi : le bouton que l'on vise ou que le clavier tient reste le même. */
  function dessiner() {
    const ici = liste.filter(arrivee => montree(arrivee.conversationId)),
      cle = ici.map(arrivee => `${arrivee.id} ${occupe}`).join('\n');
    if (cle === dessinees) return;
    dessinees = cle;
    racine.hidden = !ici.length;
    racine.replaceChildren(...ici.map(bulle));
    quandChange();
  }
  function bulle(arrivee) {
    const geste = (icone, nom, action) => {
      const bouton = boutonIcone({ icone, nom, taille: 'petite', action });
      bouton.setAttribute('aria-label', `${nom} le message en attente`);
      bouton.disabled = occupe;
      return bouton;
    };
    return noeud(
      'div',
      { classe: 'attend', role: 'group', 'aria-label': 'Message en attente' },
      signe('a-venir'),
      noeud('span', { classe: 'attend-texte', texte: texteDe(arrivee.message) }),
      !dejaParti(arrivee) &&
        noeud('span', { classe: 'attend-gestes' }, geste('ecrit', 'Modifier', () => modifier(arrivee)), geste('x', 'Retirer', () => retirer(arrivee))),
    );
  }

  /** Les messages `siens` quittent le serveur, l'un après l'autre ; ceux qui l'ont quitté : au premier refus, on s'arrête. */
  async function quitter(siens) {
    const partis = [];
    occupe = true;
    dessiner();
    try {
      for (const arrivee of siens) {
        await api(`arrivees/${arrivee.id}/retirer`, { conversationId: arrivee.conversationId });
        liste = liste.filter(autre => autre !== arrivee);
        partis.push(arrivee.message);
      }
    } catch (error) {
      notice(error?.message ?? String(error));
    } finally {
      occupe = false;
      dessiner();
    }
    return partis;
  }
  async function retirer(arrivee) {
    if ((await quitter([arrivee])).length) saisir();
  }
  async function modifier(arrivee) {
    const [message] = await quitter([arrivee]);
    if (!message) return;
    reprendre(message, arrivee.conversationId);
    saisir();
  }
  /** Partis au modèle : ils quittent l'attente ; eux, dans l'ordre. */
  function partis(ids) {
    const eux = liste.filter(arrivee => ids.includes(arrivee.id));
    if (eux.length) {
      liste = liste.filter(arrivee => !eux.includes(arrivee));
      dessiner();
    }
    return eux;
  }
  const de = conversationId => liste.filter(arrivee => arrivee.conversationId === conversationId);

  return {
    /** Ceux qui attendent dans la conversation `conversationId`, relus au serveur (une conversation ouverte). */
    async charger(conversationId) {
      let lus;
      try {
        lus = (await (await api(`arrivees?conversation=${encodeURIComponent(conversationId)}`)).json())?.arrivees ?? [];
      } catch {
        return;
      }
      liste = [...liste.filter(arrivee => arrivee.conversationId !== conversationId), ...lus];
      dessiner();
    },
    /** Un message mis en attente (la réponse du serveur à un envoi). */
    ajouter(arrivee) {
      if (!arrivee || liste.some(connue => connue.id === arrivee.id)) return;
      liste.push(arrivee);
      dessiner();
    },
    partis,
    /** Tous ceux de `conversationId` partent ensemble (une réponse qu'ils relancent) ; eux, dans l'ordre. */
    tousPartis: conversationId => partis(de(conversationId).map(arrivee => arrivee.id)),
    /**
     * Sa réponse interrompue par vous : ses messages reviennent dans la saisie, dans l'ordre. Le premier que le serveur
     * n'a pas rendu, et ceux d'après, attendent encore : ni perdus, ni en double.
     */
    async rendre(conversationId) {
      const siens = de(conversationId).filter(arrivee => !dejaParti(arrivee));
      return siens.length ? quitter(siens) : [];
    },
    de,
    /** La conversation à l'écran a changé. */
    suivre: dessiner,
  };
}
