/**
 * (21/12, les onglets en haut, étape 1.3) Les onglets dans la barre de la fenêtre : un par conversation ouverte, son
 * nom, l'ouvert surligné, × pour le fermer, « + » après eux. Leur état vit dans onglets.mjs ; ici, la page : ce que
 * chaque onglet montre, et ce qu'un clic demande à la page (ouvrir une conversation, en commencer une).
 *
 * La page ne garde qu'une conversation vivante (app.js) : l'onglet ouvert est celle-là. Son nom est l'élément
 * #conversation-title, que la page tient à jour ; il passe d'un onglet à l'autre. Les autres onglets disent le nom que
 * l'historique leur connaît.
 */
import { aller, depart, fermer, garder, nouvelle, ouvert, relire, retiree, deplacee, suivre, voisin } from './onglets.mjs';
import { projectLabel } from './project-navigation.mjs';

export const NOUVELLE = 'Nouvelle conversation';

/** Le nom d'un onglet : celui de sa conversation, ou « Nouvelle conversation ». */
export function nomDe(onglet, conversations = []) {
  if (!onglet?.id) return NOUVELLE;
  return conversations.find(item => item.id === onglet.id)?.title || NOUVELLE;
}

/** « Projet / Conversation », comme partout ailleurs. */
export function bulleDe(onglet, nom, projets = []) {
  const projet = projets.find(item => item.id === (onglet?.projet || 'inbox')) ?? { id: onglet?.projet || 'inbox' };
  return `${projectLabel(projet)} / ${nom}`;
}

/**
 * `ouvrir(id)` : la page montre la conversation `id` ; `commencer(projet)` : une nouvelle dans `projet` ; tous deux
 * dans la face où l'on est. `libre()` : faux tant que la page est tenue (un enregistrement, Moodix AI qui règle le
 * Studio) : un clic attend alors, comme ailleurs dans la barre.
 */
export function setupTabs({ $, state, node, ouvrir, commencer, libre = () => true, stockage = globalThis.localStorage }) {
  const zone = $('bar-tabs'),
    nom = $('conversation-title'),
    // Le nom que la page tient, gardé hors de la vue tant que l'onglet ouvert attend sa conversation.
    garde = node('span', 'bar-tab-kept');
  garde.hidden = true;
  let etat = depart(state.projectId || 'inbox'),
    videAvant = true;
  const plus = node('button', 'bar-plus');
  plus.id = 'tab-new';
  plus.type = 'button';
  plus.setAttribute('aria-label', NOUVELLE);
  plus.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  /** Va à l'onglet de `cible` dans la page : sa conversation, ou une nouvelle dans son projet. */
  function montrer(cible) {
    garder(etat, stockage);
    dessiner();
    if (cible.id) ouvrir(cible.id);
    else commencer(cible.projet);
  }
  function choisir(cle) {
    if (!libre() || cle === etat.ouvert) return;
    etat = aller(etat, cle);
    montrer(ouvert(etat));
  }
  function clore(cle) {
    if (!libre()) return;
    const avant = etat.ouvert;
    etat = fermer(etat, cle);
    if (etat.ouvert !== avant || cle === avant) montrer(ouvert(etat));
    else {
      garder(etat, stockage);
      dessiner();
    }
  }
  plus.onclick = () => {
    if (!libre()) return;
    etat = nouvelle(etat);
    montrer(ouvert(etat));
  };

  function dessiner() {
    const conversations = state.historyItems || [],
      projets = state.projects || [],
      onglets = etat.liste.map(onglet => {
        const ici = onglet.cle === etat.ouvert,
          // L'ouvert dit le nom que la page tient, une fois qu'elle montre sa conversation ; avant, celui de l'historique.
          vivant = ici && (state.conversationId || null) === onglet.id,
          boite = node('div', 'bar-tab' + (ici ? ' is-open' : '')),
          bouton = node('button', 'bar-tab-main'),
          dit = vivant ? nom : node('span', 'bar-tab-name', nomDe(onglet, conversations)),
          croix = node('button', 'bar-tab-close');
        boite.dataset.cle = onglet.cle;
        bouton.type = croix.type = 'button';
        if (ici) bouton.id = 'tab-open';
        bouton.title = bulleDe(onglet, dit.textContent, projets);
        bouton.append(dit, node('span', 'bar-tab-out'));
        bouton.onclick = () => choisir(onglet.cle);
        // Le clic du milieu ferme, comme dans un navigateur.
        bouton.onauxclick = event => event.button === 1 && clore(onglet.cle);
        croix.setAttribute('aria-label', 'Fermer l’onglet');
        croix.title = 'Fermer l’onglet';
        croix.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';
        croix.onclick = () => clore(onglet.cle);
        boite.append(bouton, croix);
        return boite;
      });
    const ici = ouvert(etat);
    plus.title = `${NOUVELLE} dans ${bulleDe(ici, '', projets).slice(0, -3)}`;
    if (!nom.isConnected || !onglets.some(boite => boite.contains(nom))) garde.replaceChildren(nom);
    zone.replaceChildren(...onglets, plus, garde);
  }

  return {
    /** La page a changé de conversation, ou elle a été créée, renommée, déplacée : l'onglet ouvert la suit. */
    sync() {
      const id = state.conversationId || null,
        cree = Boolean(id) && state.createdHere === id;
      etat = suivre(etat, { id, projet: state.projectId || 'inbox', cree, vide: videAvant });
      videAvant = !id && !state.messages?.length;
      garder(etat, stockage);
      dessiner();
    },
    /** Ce qui est écrit dans la saisie d'une nouvelle conversation : elle ne laisse plus sa place. */
    ecrit(texte) {
      if (!ouvert(etat)?.id) videAvant = !state.messages?.length && !String(texte || '').trim();
    },
    /** Au lancement : les onglets gardés, l'ouvert remis dans la page. Rien de gardé (ou rien à rouvrir) : faux. */
    reprendre() {
      const garde = state.saveHistory ? relire(stockage) : null;
      if (!garde) return false;
      const connues = new Map((state.historyItems || []).map(item => [item.id, item]));
      let repris = { ...garde, liste: garde.liste.filter(onglet => !onglet.id || connues.has(onglet.id)) };
      repris.liste = repris.liste.map(onglet => (onglet.id ? { ...onglet, projet: connues.get(onglet.id).projectId || 'inbox' } : onglet));
      if (!repris.liste.length) return false;
      if (!repris.liste.some(onglet => onglet.cle === repris.ouvert)) repris = { ...repris, ouvert: repris.liste[0].cle };
      etat = repris;
      montrer(ouvert(etat));
      return true;
    },
    /** Ctrl+Tab, Ctrl+Maj+Tab ; Ctrl+T ; Ctrl+W. */
    voisin: pas => libre() && etat.liste.length > 1 && ((etat = voisin(etat, pas)), montrer(ouvert(etat))),
    nouvel: () => plus.onclick(),
    fermerOuvert: () => clore(etat.ouvert),
    /** Une conversation supprimée perd son onglet (null : toutes) ; déplacée, il la suit. */
    retiree(id) {
      etat = id ? retiree(etat, id) : depart(state.projectId || 'inbox');
      garder(etat, stockage);
      dessiner();
    },
    deplacee(id, projet) {
      etat = deplacee(etat, id, projet);
      garder(etat, stockage);
      dessiner();
    },
    dessiner,
    etat: () => etat,
  };
}
