/**
 * La conversation d'un sous-agent : un clic sur sa ligne l'ouvre à la place de la conversation principale, dans le même
 * onglet. En haut, une barre : « Le site vitrine / Accessibilité du titre » ; dessous, ce qu'Axolithe lui a demandé, puis
 * ses réponses, avec leur trace, et son tour suivi en direct.
 *
 * La saisie lui écrit (« Écrivez au sous-agent… ») : il travaille, le message attend et part avant sa réponse suivante ;
 * il a fini, le serveur refuse avec sa phrase. Le modèle et « Joindre » sont éteints avec leur raison. Le premier nom de
 * la barre et Échap ramènent exactement là où vous étiez : la conversation principale n'a pas quitté la page.
 */
import { noeud } from '../composants/noeud.mjs';
import { wholeWhenCut } from '../help-tips.mjs';
import { spokenText } from '../transcript.mjs';
import { texteDe } from './attente.mjs';
import { tourGarde } from './trace/appels.mjs';
import { vueDuTourEnCours } from '../tours.mjs';

/** Le début du premier message d'un sous-agent, qu'Axolithe ajoute à la consigne (axolithe-outils, `sous_agent::DEBUT`). */
export const DEBUT = 'You are a subagent spawned by another session.\n';
/** Ce que la saisie dit dans sa vue. */
export const SAISIE = 'Écrivez au sous-agent…';
/** Pourquoi le menu du modèle est grisé dans sa vue. */
export const MEME_MODELE = 'Le même modèle que la conversation principale';
/** Pourquoi joindre est grisé dans sa vue. */
export const TEXTE_SEUL = 'Un sous-agent ne reçoit que du texte';
/** Le bouton qui arrête, dans sa vue. */
export const ARRETER = 'Arrêter le sous-agent';
/** Écrire à un sous-agent qui a fini (le serveur le dit aussi, `sous-agent-fini`). */
export const FINI = 'Ce sous-agent a fini. Écrivez à la conversation principale : Axolithe peut le reprendre.';

const FINIS = ['fini', 'interrompu', 'echec'];

/** La consigne d'un message d'Axolithe au sous-agent (`DEBUT` + consigne), sinon null (un message de vous). */
export const consigneDe = texte =>
  typeof texte === 'string' && texte.startsWith(DEBUT) ? texte.slice(DEBUT.length) : null;

/**
 * La vue. `racine` : l'élément vide posé à côté de la conversation (`principal`) dans la zone qui défile (`zone`) ; sa
 * barre se pose au-dessus de cette zone ; `panneau` : le Chat (il sait que la vue est ouverte : ses chapitres et son plan
 * se retirent) ; `titre()` : le nom de la conversation principale.
 * `ui` : ce que la page dessine (`reponse(hote, parent, nom)`, `utilisateur(texte, hote)`, `texte(cible, texte)`),
 * lit (`lire(id)`, `tourVivant(id)`), suit (`suivre({conversationId, tour, hote, nom, quitter, relire})`), et ce
 * qu'elle fait d'un message en attente (`enAttente(arrivee)`, `charger(id)`) ; `corps()` : ce qu'un envoi emporte en
 * plus (projet, réflexion). `saisie` : `{prompt, modele, joindre, arret, envoi, vider(texte)}` (« Interrompre », la flèche).
 * `garder()` / `rendre(position)` : la position de la conversation principale, prise à l'ouverture, rendue au retour.
 * `quandChange()` : la page se remet à jour (la saisie, la zone des accords).
 */
export function vueSousAgent({
  racine,
  principal,
  zone = null,
  panneau = null,
  titre = () => '',
  api,
  ui = {},
  notice = () => {},
  saisie = {},
  garder = () => ({ haut: zone?.scrollTop ?? 0 }),
  rendre = position => {
    if (zone) zone.scrollTop = position?.haut ?? 0;
  },
  quandChange = () => {},
}) {
  const conversation = noeud('span', { classe: 'coupe' }),
    nomDit = noeud('span', { classe: 'coupe' }),
    retour = noeud('button', { type: 'button', classe: 'doux', 'aria-label': 'Revenir à la conversation principale', onclick: () => fermer() }, conversation),
    barre = noeud('div', { classe: 'neuf vue-barre', hidden: true }, retour, noeud('span', { classe: 'vue-barre-trait', texte: '/' }), nomDit),
    fil = noeud('div', { classe: 'messages', id: 'fil-sous-agent', 'aria-label': 'Conversation du sous-agent' });
  wholeWhenCut(conversation);
  wholeWhenCut(nomDit);
  zone?.before(barre);
  racine.replaceChildren(fil);
  racine.hidden = true;

  /** La fiche ouverte (sous-agents.mjs), sinon null. */
  let courante = null,
    // La position de la conversation principale quand la vue s'est ouverte.
    position = null,
    // Ce qui arrête de suivre cette vue (fermée, ou un autre sous-agent ouvert) ; le tour suivi.
    quitter = null,
    tourSuivi = null,
    // Le tour que vous avez arrêté d'ici ; les mots que la saisie lui envoie à l'instant.
    arrete = null,
    enRoute = '',
    // Ce que la saisie avait avant la vue : ses mots, la bulle de « Joindre ».
    avant = null,
    joindreAvant;

  /** Ce qu'Axolithe lui a demandé. */
  function consigne(texte) {
    const corps = noeud('div', { classe: 'texte' });
    if (ui.texte) ui.texte(corps, texte);
    else corps.textContent = texte;
    return noeud('div', { classe: 'consigne' }, noeud('p', { classe: 'consigne-de', texte: 'Axolithe lui a demandé' }), corps);
  }

  /** Sa conversation relue : chaque message, comme la conversation principale les dessine. Rend les réponses par rang. */
  function transcrire(messages, nom) {
    const vues = new Map();
    let reponse = null;
    for (const [rang, message] of messages.entries()) {
      if (!message || message.internal || message.role === 'tool' || message.role === 'system') continue;
      if (message.role === 'user') {
        reponse = null;
        const texte = texteDe(message),
          donnee = consigneDe(texte);
        if (donnee !== null) fil.append(consigne(donnee));
        else ui.utilisateur?.(texte, fil);
        continue;
      }
      const vue = ui.reponse?.(fil, reponse, nom);
      if (!vue) continue;
      if (!reponse) vue.trace?.relire(tourGarde(messages, rang));
      reponse = vue;
      vues.set(rang, vue);
      const texte = spokenText(message.content);
      if (texte) ui.texte?.(vue.body, texte);
      for (const appel of message.tool_calls ?? []) vue.maquettes?.placer(appel.id);
    }
    return vues;
  }

  /** Son tour suivi en direct dans la vue, jusqu'à sa fin ou la fermeture de la vue. */
  function suivreLeTour(fiche, tour, signal, vues = new Map(), messages = []) {
    if (!tour || FINIS.includes(tour.etat) || signal.aborted) return;
    tourSuivi = tour.id;
    // « Interrompre » l'arrête maintenant : la saisie le dit.
    peindre();
    quandChange();
    void Promise.resolve(
      ui.suivre?.({
        conversationId: fiche.conversationId,
        tour,
        // Ce que sa conversation garde déjà de ce tour est dessiné : la suite continue là.
        vue: vueDuTourEnCours(vues, messages),
        messages,
        hote: fil,
        nom: fiche.nom,
        quitter: signal,
        relire: async () => {
          const ici = () => !signal.aborted && courante === fiche;
          // Arrêté d'ici : ce que vous lui aviez écrit et qui attendait revient dans la saisie.
          if (ici() && arrete === tour.id) await ui.rendre?.(fiche.conversationId);
          if (ici()) void dessiner(fiche, signal);
        },
      }),
    )
      .catch(error => notice(error?.message ?? String(error)))
      .finally(() => {
        if (tourSuivi !== tour.id) return;
        tourSuivi = null;
        peindre();
        quandChange();
      });
  }

  /** Sa conversation lue et dessinée, puis son tour suivi s'il tourne. */
  async function dessiner(fiche, signal) {
    fil.replaceChildren();
    // La consigne tout de suite, la conversation ensuite.
    if (fiche.consigne) fil.append(consigne(fiche.consigne));
    let messages;
    try {
      messages = (await ui.lire?.(fiche.conversationId)) ?? [];
    } catch (error) {
      if (!signal.aborted) notice(error?.message ?? String(error));
      return;
    }
    if (signal.aborted) return;
    fil.replaceChildren();
    const vues = transcrire(messages, fiche.nom);
    // Sa consigne pas encore écrite dans sa conversation (il démarre) : celle de l'appel.
    if (!fil.children?.length && fiche.consigne) fil.append(consigne(fiche.consigne));
    let tour = null;
    try {
      tour = (await ui.tourVivant?.(fiche.conversationId)) ?? null;
    } catch {
      tour = null;
    }
    if (!signal.aborted) suivreLeTour(fiche, tour, signal, vues, messages);
  }

  /** La saisie selon la vue : ses mots, le modèle grisé, joindre grisé ; rendue telle qu'elle était à la fermeture. */
  function peindre() {
    const { prompt, modele, joindre, arret, envoi } = saisie;
    if (courante) {
      // « Interrompre » n'arrête que lui, et seulement quand il travaille : jamais la conversation principale d'ici.
      if (arret) {
        arret.hidden = !tourSuivi;
        arret.setAttribute('aria-label', ARRETER);
        arret.title = ARRETER;
      }
      // Envoyer : à la place d'« Interrompre », et à côté dès que vous écrivez, comme dans la conversation principale.
      if (envoi) {
        const ecrit = Boolean(prompt?.value.trim());
        envoi.hidden = Boolean(tourSuivi) && !ecrit;
        envoi.disabled = !ecrit;
      }
      if (prompt && prompt.placeholder !== SAISIE) {
        avant = prompt.placeholder;
        prompt.placeholder = SAISIE;
      }
      if (modele) {
        modele.disabled = true;
        modele.dataset.tip = MEME_MODELE;
      }
      if (joindre) {
        if (joindre.dataset.tip !== TEXTE_SEUL) joindreAvant = joindre.dataset.tip;
        joindre.disabled = true;
        joindre.dataset.tip = TEXTE_SEUL;
      }
      return;
    }
    if (prompt && prompt.placeholder === SAISIE) prompt.placeholder = avant ?? '';
    if (joindre && joindre.dataset.tip === TEXTE_SEUL) {
      if (joindreAvant === undefined) delete joindre.dataset.tip;
      else joindre.dataset.tip = joindreAvant;
    }
  }

  /** Revenir à la conversation principale ; `revenir` : à sa position d'avant (pas quand une autre conversation s'ouvre). */
  function fermer({ revenir = true } = {}) {
    if (!courante) return false;
    courante = null;
    quitter?.abort();
    quitter = null;
    tourSuivi = null;
    racine.hidden = barre.hidden = true;
    principal.hidden = false;
    if (panneau?.dataset) delete panneau.dataset.vue;
    fil.replaceChildren();
    peindre();
    const ou = position;
    position = null;
    quandChange();
    if (revenir && ou) rendre(ou);
    return true;
  }

  return {
    /** Ouvre la vue du sous-agent `fiche` (sous-agents.mjs), dans l'onglet de sa conversation principale. */
    ouvrir(fiche) {
      if (!fiche?.conversationId) return false;
      // D'un sous-agent à l'autre, la position de la conversation principale reste celle d'avant le premier.
      if (!courante) position = garder();
      courante = fiche;
      quitter?.abort();
      quitter = new AbortController();
      tourSuivi = null;
      nomDit.textContent = fiche.nom;
      conversation.textContent = titre();
      principal.hidden = true;
      racine.hidden = barre.hidden = false;
      if (panneau?.dataset) panneau.dataset.vue = 'sous-agent';
      if (zone) zone.scrollTop = 0;
      peindre();
      ui.charger?.(fiche.conversationId);
      quandChange();
      void dessiner(fiche, quitter.signal);
      return true;
    },
    fermer,
    /** La vue est ouverte. */
    ouverte: () => Boolean(courante),
    /** La conversation du sous-agent montré, sinon null. */
    conversation: () => courante?.conversationId ?? null,
    /** Son nom, sinon ''. */
    nom: () => courante?.nom ?? '',
    /** La conversation principale dont il est le sous-agent, sinon null. */
    principale: () => courante?.principale ?? null,
    /** Échap : ramène à la conversation principale. Rend vrai quand la touche a servi. */
    touche(event) {
      if (!courante || event?.key !== 'Escape' || event.defaultPrevented) return false;
      event.preventDefault?.();
      fermer();
      return true;
    },
    /** La page montre maintenant la conversation `montree` : une autre que sa principale ferme la vue, sans y revenir. */
    suivre(montree) {
      if (courante && montree !== courante.principale) fermer({ revenir: false });
    },
    /**
     * La saisie envoie `texte` au sous-agent. Il travaille : son message attend dans sa boîte ; il a fini : la phrase du
     * serveur est dite, le texte reste dans la saisie. Rend vrai quand la vue a pris l'envoi.
     */
    async envoyer(texte) {
      if (!courante || !String(texte ?? '').trim()) return false;
      const fiche = courante,
        mots = String(texte).trim();
      // « Entrée » deux fois : ils partent déjà.
      if (enRoute === mots) return true;
      enRoute = mots;
      let lu;
      try {
        lu = await (
          await api('tours', {
            ...(ui.corps?.() ?? {}),
            conversationId: fiche.conversationId,
            message: { role: 'user', content: mots },
            instructions: '',
          })
        ).json();
      } catch (error) {
        notice(error?.status === 409 ? error.message || FINI : (error?.message ?? String(error)));
        return true;
      } finally {
        enRoute = '';
      }
      saisie.vider?.(mots);
      if (lu?.enAttente) ui.enAttente?.(lu.enAttente);
      // Un tour neuf (il était au repos) : suivi ici.
      else if (lu?.id && courante === fiche && quitter) {
        const tour = await ui.tourVivant?.(fiche.conversationId);
        if (courante === fiche && quitter && !tourSuivi) suivreLeTour(fiche, tour, quitter.signal);
      }
      return true;
    },
    /** « Interrompre » dans sa vue : lui seul s'arrête, jamais la conversation principale. Rend vrai, la vue ouverte. */
    arreter() {
      if (!courante) return false;
      if (!tourSuivi) return true;
      arrete = tourSuivi;
      void api(`tours/${tourSuivi}/arreter`, {}).catch(error => notice(error?.message ?? String(error)));
      return true;
    },
    peindre,
    /** Les éléments de la vue (les essais). */
    elements: { barre, retour, fil, nomDit },
  };
}
