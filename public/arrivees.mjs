/**
 * Les messages en attente (maquette « Moodix 2 », écran 3 ; 21/12). Ce que vous écrivez pendant que Moodix AI répond
 * attend dans la boîte de la conversation, au serveur (rust/ARCHITECTURE.md § 7), au lieu d'être refusé : il part
 * avant la prochaine réponse du modèle, même en plein travail.
 *
 * Une pastille par message, au-dessus de la saisie et de la zone des accords (celle-ci reste collée à la saisie : c'est
 * elle qui demande un geste) : « EN ATTENTE », le texte sur une ligne (coupé, sa bulle le donne entier), Modifier
 * (le texte se modifie sur place : Entrée garde, Échap annule) et Retirer. Parti au modèle, il quitte la pastille et
 * rejoint la conversation. La réponse interrompue par vous : il revient dans la saisie (`rendre`).
 */
import { wholeWhenCut } from './help-tips.mjs';

/** Le texte d'un message : son contenu, ou ses parties de texte. */
export function texteDe(message) {
  const contenu = message?.content;
  if (typeof contenu === 'string') return contenu;
  if (Array.isArray(contenu))
    return contenu
      .filter(partie => partie?.type === 'text')
      .map(partie => partie.text ?? '')
      .join('\n');
  return '';
}

/** Le même message, son texte remplacé (ses autres parties gardées). */
export function avecLeTexte(message, texte) {
  if (!Array.isArray(message?.content)) return { ...message, role: 'user', content: texte };
  const autres = message.content.filter(partie => partie?.type !== 'text');
  return { ...message, content: [{ type: 'text', text: texte }, ...autres] };
}

/**
 * Les pastilles. `racine` : l'élément posé au-dessus de la zone des accords ; `api(chemin, corps?)` comme la page ;
 * `montree(conversationId)` : la conversation est à l'écran ; `icone(nom)` : un symbole de index.html.
 */
export function pastillesEnAttente({ racine, node, icone = () => null, api, montree = () => true, notice = () => {} }) {
  /** Les messages en attente connus : `{id, conversationId, message}`, dans l'ordre où ils ont été écrits. */
  let liste = [],
    edition = null,
    envoi = false;
  racine.hidden = true;

  const bouton = (nom, signe, quand) => {
    const b = node('button', `arrivee-bouton arrivee-${signe}`);
    b.type = 'button';
    b.setAttribute('aria-label', nom);
    b.title = nom;
    const symbole = icone(signe === 'modifier' ? 'edit' : 'close');
    if (symbole) b.append(symbole);
    b.disabled = envoi;
    b.onclick = quand;
    return b;
  };

  function dessiner() {
    const ici = liste.filter(arrivee => montree(arrivee.conversationId));
    racine.hidden = !ici.length;
    racine.replaceChildren();
    for (const arrivee of ici) {
      const ligne = node('div', 'arrivee');
      ligne.setAttribute('aria-label', 'Message en attente');
      const etiquette = node('span', 'arrivee-etiquette', 'EN ATTENTE');
      const texte = texteDe(arrivee.message);
      if (edition === arrivee.id) {
        const champ = node('input', 'arrivee-champ');
        champ.value = texte;
        champ.setAttribute('aria-label', 'Modifier le message en attente');
        champ.onkeydown = event => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            void garder(arrivee, champ.value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            edition = null;
            dessiner();
          }
        };
        ligne.append(etiquette, champ);
        racine.append(ligne);
        champ.focus?.();
        continue;
      }
      const dit = node('span', 'arrivee-texte', texte);
      // Coupé : entier dans sa bulle (help-tips.mjs), seulement alors.
      wholeWhenCut(dit);
      ligne.append(
        etiquette,
        dit,
        bouton('Modifier', 'modifier', () => {
          edition = arrivee.id;
          dessiner();
        }),
        bouton('Retirer', 'retirer', () => void retirer(arrivee)),
      );
      racine.append(ligne);
    }
  }

  async function envoyer(travail) {
    envoi = true;
    dessiner();
    try {
      await travail();
    } catch (error) {
      notice(error?.message ?? String(error));
    } finally {
      envoi = false;
      dessiner();
    }
  }

  function garder(arrivee, texte) {
    if (!texte.trim()) return retirer(arrivee);
    edition = null;
    return envoyer(async () => {
      const lu = await (
        await api(`arrivees/${arrivee.id}/modifier`, {
          conversationId: arrivee.conversationId,
          message: avecLeTexte(arrivee.message, texte.trim()),
        })
      ).json();
      if (lu?.arrivee) liste = liste.map(a => (a.id === arrivee.id ? lu.arrivee : a));
    });
  }

  function retirer(arrivee) {
    edition = null;
    return envoyer(async () => {
      await api(`arrivees/${arrivee.id}/retirer`, { conversationId: arrivee.conversationId });
      liste = liste.filter(a => a.id !== arrivee.id);
    });
  }

  return {
    /** Ceux qui attendent dans la conversation `conversationId`, relus au serveur (une conversation ouverte). */
    async charger(conversationId) {
      let lus = [];
      try {
        lus = (await (await api(`arrivees?conversation=${encodeURIComponent(conversationId)}`)).json())?.arrivees ?? [];
      } catch {
        return;
      }
      liste = [...liste.filter(a => a.conversationId !== conversationId), ...lus];
      dessiner();
    },
    /** Un message mis en attente (la réponse du serveur à un envoi). */
    ajouter(arrivee) {
      if (!arrivee || liste.some(a => a.id === arrivee.id)) return;
      liste.push(arrivee);
      dessiner();
    },
    /** Partis au modèle : retirés des pastilles ; ceux qui y étaient, dans l'ordre. */
    partis(ids) {
      const partis = liste.filter(a => ids.includes(a.id));
      liste = liste.filter(a => !ids.includes(a.id));
      if (partis.some(a => a.id === edition)) edition = null;
      dessiner();
      return partis;
    },
    /** Tous ceux de `conversationId` partent ensemble (une réponse qu'ils relancent) : retirés ; eux, dans l'ordre. */
    tousPartis(conversationId) {
      return this.partis(liste.filter(a => a.conversationId === conversationId).map(a => a.id));
    },
    /**
     * Sa réponse interrompue par vous : les messages de `conversationId` reviennent dans la saisie, dans l'ordre. Chacun
     * est d'abord retiré du serveur ; le premier qui ne l'est pas, et ceux d'après, restent en attente : ni perdus, ni en
     * double. (« tour-… » : le message d'une réponse déjà lancée.)
     */
    async rendre(conversationId) {
      const rendus = [],
        siens = liste.filter(a => a.conversationId === conversationId && !String(a.id).startsWith('tour-'));
      if (!siens.length) return rendus;
      edition = null;
      await envoyer(async () => {
        for (const arrivee of siens) {
          await api(`arrivees/${arrivee.id}/retirer`, { conversationId });
          liste = liste.filter(a => a.id !== arrivee.id);
          rendus.push(arrivee.message);
        }
      });
      return rendus;
    },
    /** Ceux de `conversationId`. */
    de: conversationId => liste.filter(a => a.conversationId === conversationId),
    /** La conversation à l'écran a changé. */
    suivre: () => dessiner(),
  };
}
