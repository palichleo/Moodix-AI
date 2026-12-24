/**
 * Les onglets de la barre de la fenêtre : un par conversation ouverte, son nom, puis son signe ou la vignette de sa
 * dernière prise ; × au survol, « + » après eux. Leur état vit dans onglets.mjs ; ici, ce que chaque onglet montre, et ce
 * qu'un geste demande à la page.
 *
 * Les gestes : un clic ouvre, le clic du milieu et × ferment, tirer range, le clic droit donne le menu (Renommer,
 * Fermer), la molette fait défiler la rangée, Ctrl+T, Ctrl+W, Ctrl+Tab (app.js).
 *
 * La page ne garde qu'une conversation vivante (app.js) : l'onglet ouvert est celle-là, et son nom est celui de
 * #conversation-title, que la page tient à jour hors de la vue. Les autres disent le nom que l'historique leur connaît.
 * Un onglet garde ses éléments d'un dessin à l'autre : seul ce qui change est touché, rien ne clignote.
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { ouvrirMenu } from '../composants/menu.mjs';
import { noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';
import { projectLabel } from '../project-navigation.mjs';
import { aller, apres, deplacee, depart, fermer, garder, garderVus, lireVus, nouvelle, ongletDuTour, ouvert, projetRetire, ranger, relire, retiree, selonLesTours, signeDe, suivre, voisin } from './onglets.mjs';
import { surPlace } from './surplace.mjs';

export const NOUVELLE = 'Nouvelle conversation';
/** Une création qui n'est plus en cours (app.js, moodixCreations). */
const ARRETEES = ['done', 'error', 'cancelled'];

/** Le nom d'un onglet : celui de sa conversation, ou « Nouvelle conversation ». */
export function nomDe(onglet, conversations = []) {
  if (!onglet?.id) return NOUVELLE;
  return conversations.find(item => item.id === onglet.id)?.title || NOUVELLE;
}

/** « Projet / Conversation », comme partout ailleurs. */
export function bulleDe(onglet, nom, projets = []) {
  const id = onglet?.projet || 'inbox';
  return `${projectLabel(projets.find(item => item.id === id) ?? { id })} / ${nom}`;
}

/**
 * `ouvrir(id)` : la page montre la conversation `id` ; `commencer(projet)` : une nouvelle dans `projet` ; tous deux
 * dans la face où l'on est, et rendent une promesse, finie quand la page y est, ou n'a pas pu y aller. `libre()` : faux
 * tant que la page est tenue (un enregistrement, Moodix AI qui règle le Studio) : un clic attend alors. `revenir()` :
 * l'onglet ouvert choisi, la page y revient depuis les Archives. `renommer(id, nom)` : au serveur.
 */
export function setupTabs({
  $,
  state,
  ouvrir,
  commencer,
  renommer = async () => {},
  revenir = () => {},
  libre = () => true,
  vignette = () => '',
  // La dernière création du serveur, finie comprise (`tools/job`) : son état ne dit plus rien d'elle une fois finie.
  derniere = async () => null,
  // Les tours que le serveur conduit : `[{ id, conversationId, racine, etat }]`.
  toursEnCours = null,
  stockage = globalThis.localStorage,
}) {
  const zone = $('bar-tabs'),
    titre = $('conversation-title');
  let etat = depart(state.projectId || 'inbox'),
    videAvant = true;
  const plus = boutonIcone({ icone: 'plus', nom: NOUVELLE, action: () => nouvel() });
  plus.id = 'tab-new';
  // La rangée : elle défile de côté quand les onglets ont rétréci jusqu'au bout ; « + » reste collé après elle.
  const rangee = noeud('div', { classe: 'onglets-rangee', 'data-no-drag': true });
  rangee.addEventListener(
    'wheel',
    evenement => {
      if (!evenement.deltaY || rangee.scrollWidth <= rangee.clientWidth) return;
      evenement.preventDefault();
      rangee.scrollLeft += evenement.deltaY;
    },
    { passive: false },
  );

  // ------------------------------------------------------------------------------------ ce que l'on sait de chacune
  const activite = new Map(),
    de = id => activite.get(id) ?? {},
    noter = (id, champs) => {
      if (!id) return;
      activite.set(id, apres(de(id), champs, id === (state.conversationId || null)));
      dessiner();
    };
  // La dernière création ratée d'une conversation, dite par le serveur avec elle : le signe reste jusqu'à ce qu'on y
  // aille, que la page ait été là ou non.
  const vus = lireVus(stockage),
    echecDe = id => (id && (state.historyItems || []).find(item => item.id === id)?.echec) || null,
    echecNonVu = id => Boolean(echecDe(id)) && id !== (state.conversationId || null) && vus.get(id) !== echecDe(id);
  function echecVu(id) {
    const echec = echecDe(id);
    if (!echec || vus.get(id) === echec) return;
    vus.set(id, echec);
    garderVus(vus, stockage);
  }
  /** Ce que dit une conversation, dans son onglet comme dans les projets : { signe, vignette }. */
  const ditDe = id => ({
    signe: signeDe({ ...de(id), attend: Boolean(de(id).attend || de(id).bloquee), rate: Boolean(de(id).rate) || echecNonVu(id) }),
    vignette: id ? vignette(id) : '',
  });
  // Les tours vus de chaque conversation principale : leur dernier état, le dernier changé à la fin.
  const toursDe = new Map(),
    /** Ce qu'une conversation fait, d'après ses tours et la création en cours. */
    travailDe = id => {
      const dit = selonLesTours(toursDe.get(id)?.values() ?? []);
      return job?.conversationId === id ? { ...dit, travaille: true } : dit;
    };
  async function relireLesTours() {
    const tours = await Promise.resolve(toursEnCours?.()).catch(() => null);
    if (!tours) return;
    const vus = new Map();
    for (const { id, conversationId, racine = conversationId, etat } of tours) vus.set(racine, (vus.get(racine) ?? new Map()).set(id, etat));
    for (const onglet of new Set([...toursDe.keys(), ...vus.keys()])) {
      const avant = travailDe(onglet);
      if (vus.has(onglet)) toursDe.set(onglet, vus.get(onglet));
      else toursDe.delete(onglet);
      const ici = travailDe(onglet);
      if (ici.travaille !== avant.travaille || ici.attend !== avant.attend) noter(onglet, ici);
    }
  }
  let relus = false,
    // Rien n'est gardé avant que la liste gardée ait été relue (au lancement, la page se dessine avant de la relire).
    lue = false,
    job = null,
    relirePrises = () => {};

  // ------------------------------------------------------------------------------------ aller, fermer, commencer
  const enregistrer = () => lue && garder(etat, stockage);
  /**
   * La page en route vers l'onglet choisi : avant d'y aller, elle enregistre la conversation qu'elle quitte et redessine
   * ses listes (sync) ; elle la montre encore. En route, la conversation quittée ne reprend pas d'onglet.
   */
  let enRoute = null;
  // L'onglet choisi s'allume d'abord ; la page change ensuite (quitter une longue conversation prend un dixième de seconde).
  // 50 ms au plus : une fenêtre recouverte ou un ordinateur chargé ne dessine pas, et la conversation doit venir quand même.
  const peint = () =>
    new Promise(suite => {
      if (typeof requestAnimationFrame !== 'function' || document.hidden) return suite();
      requestAnimationFrame(() => setTimeout(suite));
      setTimeout(suite, 50);
    });
  function montrer(cible, neuf = false) {
    enregistrer();
    dessiner();
    const route = (enRoute = { id: cible.id ?? null });
    return peint()
      // (Un autre onglet choisi entre-temps : seulement lui.)
      .then(() => enRoute === route && (cible.id ? ouvrir(cible.id) : commencer(cible.projet, neuf)))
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
    const ici = cle === etat.ouvert;
    if (ici && !libre()) return;
    etat = fermer(etat, cle);
    if (ici) return montrer(ouvert(etat));
    enregistrer();
    dessiner();
  }
  function nouvel(projet) {
    if (!libre()) return;
    etat = projet ? nouvelle(etat, projet) : nouvelle(etat);
    montrer(ouvert(etat), true);
  }

  // ------------------------------------------------------------------------------------ les gestes d'un onglet
  function menuDe(vue, evenement) {
    evenement.preventDefault();
    const { onglet } = vue,
      ferme = onglet.id ? '' : 'Écrivez-lui d’abord';
    ouvrirMenu(
      vue.corps,
      [
        { mot: 'Renommer', icone: 'ecrit', eteint: state.saveHistory === false ? 'L’historique est éteint' : ferme, action: () => ecrire(vue) },
        null,
        { mot: 'Fermer', icone: 'x', note: 'Ctrl W', action: () => clore(onglet.cle) },
      ],
      { nom: 'Cet onglet', aligne: 'start' },
    );
  }
  /** Son nom s'écrit dans l'onglet. */
  function ecrire(vue) {
    const { id } = vue.onglet,
      saisie = surPlace({
        nom: 'Nom de la conversation',
        valeur: vue.nom.textContent,
        max: 120,
        garde: async nom => {
          vue.nom.textContent = nom;
          await renommer(id, nom);
        },
        fini: clavier => {
          saisie.remove();
          vue.boite.classList.remove('s-ecrit');
          vue.vu = '';
          dessiner();
          if (clavier) vue.corps.focus();
        },
      });
    vue.boite.classList.add('s-ecrit');
    vue.boite.append(saisie);
    saisie.commencer();
  }
  /**
   * Tirer un onglet le range : il suit la souris, ses voisins passent de l'autre côté quand il les a dépassés à moitié.
   * (Ce sont eux qui changent de place dans la page : déplacé, l'onglet tenu perdrait la souris.)
   */
  let tenu = null;
  /** Les voisins de l'onglet tiré s'arrêtent à son bord : leur nom ne passe pas sous le sien. Sans onglet : tous entiers. */
  function arreter(boite = null, ecart = 0) {
    const gauche = boite && boite.offsetLeft + ecart,
      droite = boite && gauche + boite.offsetWidth;
    for (const autre of rangee.children) {
      const apres = autre === boite?.nextElementSibling ? Math.max(0, droite - autre.offsetLeft) : 0,
        avant = autre === boite?.previousElementSibling ? Math.max(0, autre.offsetLeft + autre.offsetWidth - gauche) : 0;
      autre.style.clipPath = avant || apres ? `inset(0 ${avant}px 0 ${apres}px)` : '';
    }
  }
  function tirer(vue, appui) {
    if (appui.button !== 0 || etat.liste.length < 2) return;
    const { boite } = vue;
    let depuis = appui.clientX;
    const bouge = evenement => {
      if (tenu !== vue) {
        if (Math.abs(evenement.clientX - depuis) < 5) return;
        tenu = vue;
        boite.classList.add('tire');
        boite.setPointerCapture?.(evenement.pointerId);
      }
      for (;;) {
        const ecart = evenement.clientX - depuis,
          autre = ecart < 0 ? boite.previousElementSibling : boite.nextElementSibling;
        // (Un peu plus que la moitié : passé d'un côté, il ne repasse pas aussitôt de l'autre.)
        if (!autre || Math.abs(ecart) < autre.offsetWidth / 2 + 4) break;
        const avant = boite.offsetLeft;
        if (ecart < 0) boite.after(autre);
        else boite.before(autre);
        depuis += boite.offsetLeft - avant;
      }
      // Au bout de la rangée, il n'en sort pas.
      const ecart = evenement.clientX - depuis,
        reste = ecart < 0 ? boite.previousElementSibling : boite.nextElementSibling;
      boite.style.translate = (reste ? ecart : 0) + 'px 0';
      arreter(boite, reste ? ecart : 0);
    };
    const lache = () => {
      removeEventListener('pointermove', bouge);
      removeEventListener('pointerup', lache);
      removeEventListener('pointercancel', lache);
      if (tenu !== vue) return;
      boite.classList.remove('tire');
      boite.style.translate = '';
      arreter();
      etat = ranger(etat, vue.onglet.cle, [...rangee.children].indexOf(boite));
      enregistrer();
      // Le clic qui suit le lâcher n'ouvre rien.
      setTimeout(() => {
        tenu = null;
        dessiner();
        // L'ouvert, lâché derrière le bord de la rangée, revient en vue.
        cadrer();
      });
    };
    addEventListener('pointermove', bouge);
    addEventListener('pointerup', lache);
    addEventListener('pointercancel', lache);
  }

  // ------------------------------------------------------------------------------------ le dessin
  const vues = new Map(),
    // Une image illisible n'est plus remise.
    cassees = new Set();
  function faire(onglet) {
    const nom = noeud('span', { classe: 'coupe' }),
      dit = noeud('span', { classe: 'onglet-dit' }),
      corps = noeud('button', { classe: 'onglet-corps', type: 'button' }, nom, dit),
      croix = boutonIcone({ icone: 'x', nom: 'Fermer l’onglet', taille: 'petite', classe: 'onglet-x', action: () => clore(vue.onglet.cle) }),
      boite = noeud('div', { classe: 'onglet', data: { cle: onglet.cle } }, corps, croix),
      vue = { onglet, boite, corps, nom, dit, vu: '' };
    corps.onclick = () => tenu || choisir(vue.onglet.cle);
    corps.onauxclick = evenement => evenement.button === 1 && clore(vue.onglet.cle);
    corps.onpointerdown = evenement => tirer(vue, evenement);
    boite.oncontextmenu = evenement => menuDe(vue, evenement);
    return vue;
  }
  function image(adresse) {
    const element = noeud('img', { classe: 'onglet-vignette', alt: '', decoding: 'async' });
    element.onerror = () => {
      cassees.add(adresse);
      element.remove();
    };
    element.src = adresse;
    return element;
  }
  /** Un onglet tel qu'il doit être ; rien n'est touché s'il l'est déjà. */
  function peindre(onglet, conversations, projets) {
    let vue = vues.get(onglet.cle);
    if (!vue) vues.set(onglet.cle, (vue = faire(onglet)));
    vue.onglet = onglet;
    const ici = onglet.cle === etat.ouvert,
      // L'ouvert dit le nom que la page tient, une fois qu'elle montre sa conversation ; avant, celui de l'historique.
      nom = (ici && (state.conversationId || null) === onglet.id && titre.textContent) || nomDe(onglet, conversations),
      dit = ditDe(onglet.id),
      vignette = !dit.signe && !cassees.has(dit.vignette) ? dit.vignette : '',
      bulle = bulleDe(onglet, nom, projets),
      vu = [ici, nom, bulle, dit.signe, vignette].join('\n');
    if (vue.vu === vu) return vue.boite;
    vue.vu = vu;
    vue.boite.classList.toggle('ouvert', ici);
    if (ici) vue.corps.setAttribute('aria-current', 'page');
    else vue.corps.removeAttribute('aria-current');
    vue.nom.textContent = nom;
    vue.corps.dataset.tip = bulle;
    const montre = dit.signe || vignette;
    if (vue.montre !== montre) {
      vue.montre = montre;
      vue.dit.replaceChildren(...(dit.signe ? [signe(dit.signe)] : vignette ? [image(vignette)] : []));
    }
    return vue.boite;
  }
  /** L'onglet ouvert toujours visible : la rangée défile jusqu'à lui. */
  function cadrer() {
    const deborde = rangee.scrollWidth > rangee.clientWidth + 1;
    rangee.classList.toggle('deborde', deborde);
    const boite = vues.get(etat.ouvert)?.boite;
    if (!deborde || !boite) return;
    const gauche = boite.offsetLeft - rangee.offsetLeft,
      droite = gauche + boite.offsetWidth,
      vu = rangee.clientWidth - 28;
    if (gauche < rangee.scrollLeft) rangee.scrollLeft = gauche;
    else if (droite > rangee.scrollLeft + vu) rangee.scrollLeft = droite - vu;
  }
  globalThis.addEventListener?.('resize', cadrer);
  let place = '';
  function dessiner() {
    const conversations = state.historyItems || [],
      projets = state.projects || [],
      boites = etat.liste.map(onglet => peindre(onglet, conversations, projets));
    for (const cle of vues.keys()) if (!etat.liste.some(onglet => onglet.cle === cle)) vues.delete(cle);
    // Un onglet tenu à la souris : la rangée ne se range pas sous elle.
    if (!tenu && (boites.length !== rangee.children.length || boites.some((boite, i) => rangee.children[i] !== boite))) rangee.replaceChildren(...boites);
    if (rangee.parentNode !== zone) zone.replaceChildren(rangee, plus);
    plus.dataset.tip = plus.dataset.nom = `${NOUVELLE} dans ${bulleDe(ouvert(etat), '', projets).slice(0, -3)}`;
    // (Mesurer coûte : seulement quand la rangée ou l'onglet ouvert a changé.)
    const la = etat.ouvert + '\n' + boites.length;
    if (la !== place) {
      place = la;
      cadrer();
    }
  }
  // La page change ce nom sans rien redessiner (Moodix AI la nomme, on la renomme).
  if (typeof MutationObserver === 'function') new MutationObserver(() => dessiner()).observe(titre, { childList: true, characterData: true, subtree: true });

  const controle = {
    /** La page a changé de conversation, ou elle a été créée, renommée, déplacée : l'onglet ouvert la suit. */
    sync() {
      // Jamais d'onglet pour une conversation qui a un parent (un sous-agent).
      if (state.conversationId && (state.historyItems || []).some(item => item.id === state.conversationId && item.parent)) return;
      const id = state.conversationId || null;
      if (enRoute && id !== enRoute.id) return dessiner();
      const cree = Boolean(id) && state.createdHere === id;
      // Vu : son signe s'en va.
      if (id && (de(id).nonVu || de(id).rate)) activite.set(id, { ...de(id), nonVu: false, rate: false });
      echecVu(id);
      etat = suivre(etat, { id, projet: state.projectId || 'inbox', cree, vide: videAvant });
      videAvant = !id && !state.messages?.length && !$('prompt').value.trim() && !state.images?.length && !state.videos?.length;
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
        const tours = toursDe.get(onglet) ?? new Map(),
          tour = evenement.id ?? evenement.conversationId;
        tours.delete(tour);
        toursDe.set(onglet, tours.set(tour, evenement.etat));
        noter(onglet, travailDe(onglet));
      });
      // Au lancement, et quand le fil a manqué des événements : ce que le serveur conduit, et rien d'autre.
      fil.ecouter('trou', () => void relireLesTours());
      void relireLesTours();
      // (Le fil dit une prise changée par le serveur ; une prise faite, c'est la fin de sa création : `statut`.)
      relirePrises = prises;
      fil.ecouter('prise', () => prises());
    },
    /** L'état du serveur : la création en cours (une seule à la fois aujourd'hui), dans sa conversation. */
    statut(status) {
      const suivant = status?.toolJob ?? null,
        enCours = suivant && !ARRETEES.includes(suivant.state) ? suivant : null,
        finie = job && enCours?.conversationId !== job.conversationId ? job : null,
        commence = Boolean(enCours) && job?.conversationId !== enCours.conversationId;
      job = enCours;
      if (finie) {
        // (Le tour qui l'a demandée continue : l'onglet travaille encore.)
        const { travaille, attend } = travailDe(finie.conversationId);
        noter(finie.conversationId, { travaille, attend, rate: suivant?.state === 'error' && suivant.conversationId === finie.conversationId });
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
      if (commence) noter(enCours.conversationId, { travaille: true });
    },
    /** Un message de la conversation `id` est resté sans réponse (chat/demandes/) : elle vous attend. */
    bloquee(id, oui) {
      if (Boolean(de(id).bloquee) !== oui) noter(id, { bloquee: oui });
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
     * page (`reprendre`, finie quand il y est), si elle ne reprend pas déjà la sienne. Rien de gardé, ou rien à rouvrir : faux.
     */
    relire() {
      const garde = state.saveHistory ? relire(stockage) : null;
      relus = false;
      lue = true;
      if (!garde) return false;
      // Ce que le serveur connaît encore, et seulement les conversations principales.
      const connues = new Map((state.historyItems || []).filter(item => !item.parent).map(item => [item.id, item])),
        liste = garde.liste
          .filter(onglet => !onglet.id || connues.has(onglet.id))
          .map(onglet => (onglet.id ? { ...onglet, projet: connues.get(onglet.id).projectId || 'inbox' } : onglet));
      if (!liste.length) return false;
      etat = { ...garde, liste, ouvert: liste.some(onglet => onglet.cle === garde.ouvert) ? garde.ouvert : liste[0].cle };
      dessiner();
      return (relus = true);
    },
    async reprendre() {
      if (!relus) return false;
      await montrer(ouvert(etat));
      return true;
    },
    /** Ctrl+Tab, Ctrl+Maj+Tab ; Ctrl+T, et le « + » d'un projet ; Ctrl+W. */
    voisin: pas => libre() && etat.liste.length > 1 && ((etat = voisin(etat, pas)), montrer(ouvert(etat))),
    nouvel,
    fermerOuvert: () => clore(etat.ouvert),
    ditDe,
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
