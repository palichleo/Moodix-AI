/**
 * (21/12, les onglets en haut, étape 1.3) Les onglets dans la barre de la fenêtre : un par conversation ouverte, son
 * nom, l'ouvert surligné, × pour le fermer, « + » après eux. Leur état vit dans onglets.mjs ; ici, la page : ce que
 * chaque onglet montre, et ce qu'un clic demande à la page (ouvrir une conversation, en commencer une).
 *
 * La page ne garde qu'une conversation vivante (app.js) : l'onglet ouvert est celle-là. Son nom est l'élément
 * #conversation-title, que la page tient à jour ; il passe d'un onglet à l'autre. Les autres onglets disent le nom que
 * l'historique leur connaît.
 */
import { aller, apres, deplacee, depart, fermer, garder, garderVus, lireVus, nouvelle, ongletDuTour, ouvert, projetRetire, relire, retiree, selonLesTours, sortie, suivre, voisin } from './onglets.mjs';
import { projectLabel } from './project-navigation.mjs';

export const NOUVELLE = 'Nouvelle conversation';
/** Une création qui n'est plus en cours (app.js, moodixCreations). */
const ARRETEES = ['done', 'error', 'cancelled'];
/** Le petit rond qui tourne : un anneau ivoire à 20 % et un arc ivoire, un tour en 1,2 s (moodix.css). */
const ROND =
  '<svg class="bar-tab-ring" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" ' +
  'stroke="rgba(236,230,221,.2)" stroke-width="2"/><circle cx="8" cy="8" r="6" fill="none" stroke="#ece6dd" ' +
  'stroke-width="2" stroke-dasharray="37.7" stroke-dashoffset="22" transform="rotate(-90 8 8)" stroke-linecap="round"/></svg>';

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
 * dans la face où l'on est, et rendent ce que la page fait (une promesse : finie, elle y est, ou n'a pas pu y aller). `libre()` : faux tant que la page est tenue (un enregistrement, Moodix AI qui règle le
 * Studio) : un clic attend alors, comme ailleurs dans la barre. `revenir()` : l'onglet ouvert choisi, la page y revient
 * depuis les Archives.
 */
export function setupTabs({
  $,
  state,
  node,
  ouvrir,
  commencer,
  revenir = () => {},
  libre = () => true,
  vignette = () => '',
  // La dernière création du serveur, finie comprise (`tools/job`) : son état ne dit plus rien d'elle une fois finie.
  derniere = async () => null,
  stockage = globalThis.localStorage,
}) {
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
  plus.innerHTML = '<svg aria-hidden="true"><use href="#i-bar-plus"/></svg>';
  // La rangée des onglets : elle défile de côté quand ils ont rétréci jusqu'à 112 px ; « + » reste collé après elle.
  const rangee = node('div', 'bar-tabs-row');
  rangee.addEventListener(
    'wheel',
    event => {
      if (!event.deltaY || rangee.scrollWidth <= rangee.clientWidth) return;
      event.preventDefault();
      rangee.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  // Ce que la page sait de chaque conversation : Moodix AI y travaille, il attend, fini pas encore vu, prise ratée.
  const activite = new Map(),
    de = id => activite.get(id) ?? {},
    noter = (id, champs) => {
      if (!id) return;
      // Fini (ou raté) pendant que son onglet n'est pas ouvert : le petit carré, jusqu'à ce qu'on y aille.
      activite.set(id, apres(de(id), champs, id === (state.conversationId || null)));
      dessiner();
    };
  // La dernière création ratée d'une conversation, dite par le serveur avec elle (la liste, le fil) : ambre jusqu'à ce
  // qu'on y aille, que la page ait été là ou non.
  const vus = lireVus(stockage),
    echecDe = id => (id && (state.historyItems || []).find(item => item.id === id)?.echec) || null,
    echecNonVu = id => Boolean(echecDe(id)) && id !== (state.conversationId || null) && vus.get(id) !== echecDe(id);
  function echecVu(id) {
    const echec = echecDe(id);
    if (!echec || vus.get(id) === echec) return;
    vus.set(id, echec);
    garderVus(vus, stockage);
  }
  // Rien n'est gardé avant que la liste gardée ait été relue (au lancement, la page se dessine avant de la relire).
  // Les tours vus de chaque conversation principale : leur dernier état, par tour.
  const toursDe = new Map();
  let relus = false,
    lue = false,
    job = null,
    relirePrises = () => {};

  const enregistrer = () => lue && garder(etat, stockage);
  /**
   * (21/12, Léo : « ça ferme pas l'onglet, il faut recliquer ») La page en route vers l'onglet choisi : avant d'y
   * aller, elle enregistre la conversation qu'elle quitte et redessine ses listes, les onglets avec (sync) ; elle la
   * montre encore, et sync lui redonnait un onglet, à la fin : l'onglet fermé revenait. En route, la conversation
   * quittée ne reprend pas d'onglet ; arrivée (ou restée où elle était), les onglets suivent la page.
   */
  let enRoute = null;
  /** Va à l'onglet de `cible` dans la page : sa conversation, ou une nouvelle dans son projet (`neuf` : demandée par « + »). */
  function montrer(cible, neuf = false) {
    enregistrer();
    dessiner();
    const route = (enRoute = { id: cible.id ?? null });
    Promise.resolve()
      .then(() => (cible.id ? ouvrir(cible.id) : commencer(cible.projet, neuf)))
      .catch(() => {})
      .finally(() => {
        if (enRoute !== route) return;
        enRoute = null;
        controle.sync();
      });
  }
  function choisir(cle) {
    if (cle === etat.ouvert) return revenir();
    if (!libre()) return;
    etat = aller(etat, cle);
    montrer(ouvert(etat));
  }
  function clore(cle) {
    // Un autre que l'ouvert : rien ne change dans la page, il se ferme tout de suite, même quand elle est tenue.
    if (cle !== etat.ouvert) {
      etat = fermer(etat, cle);
      enregistrer();
      dessiner();
      return;
    }
    if (!libre()) return;
    etat = fermer(etat, cle);
    montrer(ouvert(etat));
  }
  plus.onclick = () => {
    if (!libre()) return;
    etat = nouvelle(etat);
    montrer(ouvert(etat), true);
  };

  /**
   * Les vignettes, gardées d'un dessin à l'autre : jamais redemandées au serveur à chaque événement (celle d'un clip
   * est son film : la redemander gênait sa lecture). Une image illisible n'est plus remise.
   */
  const images = new Map(),
    cassees = new Set();
  function imageDe(adresse) {
    let image = images.get(adresse);
    if (image) return image;
    image = node('img', 'bar-tab-picture');
    image.alt = '';
    image.decoding = 'async';
    image.onerror = () => {
      cassees.add(adresse);
      images.delete(adresse);
      image.remove();
    };
    image.src = adresse;
    images.set(adresse, image);
    return image;
  }
  /** Ce qui sort à droite de l'onglet : le rond, la vignette de la dernière prise, le petit carré. */
  function sortir(onglet) {
    const boite = node('span', 'bar-tab-out'),
      vue = sortie({ ...de(onglet.id), rate: Boolean(de(onglet.id).rate) || echecNonVu(onglet.id), vignette: onglet.id ? vignette(onglet.id) : '' });
    if (vue.vignette && !cassees.has(vue.vignette)) boite.append(imageDe(vue.vignette));
    if (vue.rond) boite.insertAdjacentHTML('beforeend', ROND);
    if (vue.carre) boite.append(node('i', 'bar-tab-dot' + (vue.carre === 'ambre' ? ' is-failed' : '')));
    return boite;
  }
  /** L'onglet ouvert toujours visible : la rangée défile jusqu'à lui. */
  function montrerOuvert() {
    const boite = rangee.querySelector('.bar-tab.is-open');
    if (!boite || rangee.scrollWidth <= rangee.clientWidth) return;
    const gauche = boite.offsetLeft - rangee.offsetLeft,
      droite = gauche + boite.offsetWidth,
      vu = rangee.clientWidth - 28;
    if (gauche < rangee.scrollLeft) rangee.scrollLeft = gauche;
    else if (droite > rangee.scrollLeft + vu) rangee.scrollLeft = droite - vu;
  }
  function deborde() {
    rangee.classList.toggle('is-overflowing', rangee.scrollWidth > rangee.clientWidth + 1);
    montrerOuvert();
  }
  globalThis.addEventListener?.('resize', deborde);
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
        bouton.append(dit, sortir(onglet));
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
    if (!onglets.some(boite => boite.contains(nom))) garde.replaceChildren(nom);
    rangee.replaceChildren(...onglets);
    if (rangee.parentNode !== zone) zone.replaceChildren(rangee, plus, garde);
    deborde();
  }

  const controle = {
    /** La page a changé de conversation, ou elle a été créée, renommée, déplacée : l'onglet ouvert la suit. */
    sync() {
      // Jamais d'onglet pour une conversation qui a un parent (un sous-agent) : la page la montrera dans l'onglet de sa
      // conversation principale (`vue`).
      if (state.conversationId && (state.historyItems || []).some(item => item.id === state.conversationId && item.parent)) return;
      const id = state.conversationId || null;
      // En route vers un autre onglet : la conversation que la page quitte ne reprend pas d'onglet (montrer).
      if (enRoute && id !== enRoute.id) return dessiner();
      const cree = Boolean(id) && state.createdHere === id;
      // Vu : son petit carré s'en va.
      if (id && (de(id).nonVu || de(id).rate)) activite.set(id, { ...de(id), nonVu: false, rate: false });
      echecVu(id);
      etat = suivre(etat, { id, projet: state.projectId || 'inbox', cree, vide: videAvant });
      videAvant = !id && !state.messages?.length;
      enregistrer();
      dessiner();
    },
    /**
     * Le fil du serveur (fil.mjs) : chaque tour de Moodix AI dit s'il travaille, attend ou a fini, dans quelle
     * conversation ; une prise faite, la vignette relue (`prises`).
     */
    suivre(fil, prises = () => {}) {
      // Chaque tour par son identifiant, rangé sous l'onglet de sa conversation principale : plusieurs à la fois, ceux
      // que la page n'a pas lancés aussi (un message en attente qui part seul).
      fil.ecouter('tour', evenement => {
        const onglet = ongletDuTour(evenement);
        if (evenement?.quoi !== 'etat' || !onglet) return;
        const tours = (toursDe.get(onglet) ?? new Map()).set(evenement.id ?? evenement.conversationId, evenement.etat);
        toursDe.set(onglet, tours);
        noter(onglet, selonLesTours(tours.values()));
      });
      // (Le fil dit une prise changée par le serveur ; une prise faite, c'est la fin de sa création : `statut`.)
      relirePrises = prises;
      fil.ecouter('prise', () => prises());
    },
    /** L'état du serveur : la création en cours (une seule à la fois aujourd'hui), dans sa conversation. */
    statut(status) {
      const suivant = status?.toolJob ?? null,
        enCours = suivant && !ARRETEES.includes(suivant.state) ? suivant : null;
      if (job && (!enCours || enCours.conversationId !== job.conversationId)) {
        const finie = job;
        noter(finie.conversationId, { travaille: false, rate: suivant?.state === 'error' && suivant.conversationId === finie.conversationId });
        relirePrises();
        // Finie, elle n'est plus dans l'état du serveur : a-t-elle raté ? Arrêtée par l'utilisateur, ce n'est pas un échec.
        void Promise.resolve()
          .then(derniere)
          .then(vue => {
            if (vue?.id !== finie.id || vue.state !== 'error' || vue.record) return;
            if (finie.conversationId !== (state.conversationId || null)) noter(finie.conversationId, { rate: true });
          })
          .catch(() => {});
      }
      if (enCours && (!job || job.conversationId !== enCours.conversationId)) noter(enCours.conversationId, { travaille: true });
      job = enCours;
    },
    /** Le fil : la conversation `id` écrite par le serveur, et l'appel de sa dernière création si elle a raté. */
    echec(id, appel = null) {
      const item = (state.historyItems || []).find(item => item.id === id);
      if (!item || (item.echec ?? null) === appel) return;
      item.echec = appel;
      if (id === (state.conversationId || null)) echecVu(id);
      dessiner();
    },
    /** Ce qui est écrit dans la saisie d'une nouvelle conversation : elle ne laisse plus sa place. */
    ecrit(texte) {
      if (!ouvert(etat)?.id) videAvant = !state.messages?.length && !String(texte || '').trim();
    },
    /**
     * Au lancement : les onglets gardés (`relire`), ceux dont la conversation existe encore ; puis l'ouvert remis dans la
     * page (`reprendre`), si elle ne reprend pas déjà la sienne. Rien de gardé, ou rien à rouvrir : faux.
     */
    relire() {
      const garde = state.saveHistory ? relire(stockage) : null;
      relus = false;
      lue = true;
      if (!garde) return false;
      // Ce que le serveur connaît encore, et seulement les conversations principales.
      const connues = new Map((state.historyItems || []).filter(item => !item.parent).map(item => [item.id, item]));
      let repris = { ...garde, liste: garde.liste.filter(onglet => !onglet.id || connues.has(onglet.id)) };
      repris.liste = repris.liste.map(onglet => (onglet.id ? { ...onglet, projet: connues.get(onglet.id).projectId || 'inbox' } : onglet));
      if (!repris.liste.length) return false;
      if (!repris.liste.some(onglet => onglet.cle === repris.ouvert)) repris = { ...repris, ouvert: repris.liste[0].cle };
      etat = repris;
      dessiner();
      return (relus = true);
    },
    reprendre() {
      if (!relus) return false;
      montrer(ouvert(etat));
      return true;
    },
    /** Ctrl+Tab, Ctrl+Maj+Tab ; Ctrl+T ; Ctrl+W. */
    voisin: pas => libre() && etat.liste.length > 1 && ((etat = voisin(etat, pas)), montrer(ouvert(etat))),
    /** Ctrl+T ; le « + » d'un projet du panneau (`projet`). */
    nouvel(projet) {
      if (!libre()) return;
      etat = projet ? nouvelle(etat, projet) : nouvelle(etat);
      montrer(ouvert(etat), true);
    },
    /** Ce qui sort d'une conversation, comme dans son onglet (le panneau des projets). */
    sortieDe: id => sortir({ id }),
    fermerOuvert: () => clore(etat.ouvert),
    /** Une conversation supprimée perd son onglet (null : toutes) ; déplacée, il la suit. */
    retiree(id) {
      etat = id ? retiree(etat, id) : depart(state.projectId || 'inbox');
      enregistrer();
      dessiner();
    },
    deplacee(id, projet) {
      etat = deplacee(etat, id, projet);
      enregistrer();
      dessiner();
    },
    /** Un projet supprimé : ses conversations, et leurs onglets, vont dans le projet par défaut. */
    projetRetire(projet) {
      etat = projetRetire(etat, projet);
      enregistrer();
      dessiner();
    },
    dessiner,
    etat: () => etat,
  };
  return controle;
}
