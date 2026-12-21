/**
 * La zone de demande d'accord (maquette « Moodix 2 », MdAsk, 20/12) : au-dessus de la saisie, quand Moodix AI veut
 * lancer une commande, lire hors du Workspace, ou écrire, selon le niveau des Autorisations du fournisseur qui répond
 * (21/12). À côté du titre, en quelques mots, pourquoi elle est posée (`raison` du serveur). Fond un peu plus clair,
 * bord gauche ambre, la commande exacte en chasse fixe, coupée en fondu après 3 lignes (« … » la montre entière).
 * Dans l'ordre : « Toujours autoriser… » (quand il existe), Refuser, Autoriser. Elle pose aussi « Continuer ? » quand
 * le message a fait un bloc de réponses du modèle (`kind: 'continuer'`, 21/12) : Arrêter, Continuer, sans commande.
 *
 * La demande vient du serveur (l'attente du tour, `kind: 'accord'`) ; la réponse y repart (`tours/{id}/reponse`,
 * `{accord: {id, choix}}`), et c'est le serveur seul qui retient un « toujours ». La saisie et « Arrêter » restent
 * utilisables pendant l'attente : la zone ne prend jamais la main.
 *
 * (21/12) Lire une page du web (`genre: 'web'`) : la zone montre le site, l'adresse entière dans sa bulle ; « Toujours
 * autoriser » retient le site pour le projet. Chercher sur le web (`genre: 'recherche'`, à « Toujours demander »
 * seulement) : la requête, qui part chez Exa ; « Toujours autoriser les recherches » le retient pour le projet.
 *
 * (21/12) Plusieurs conversations répondent à la fois : chaque tour garde sa demande, et la zone ne dessine que celle
 * de la conversation à l'écran, la plus ancienne qui attend d'abord ; répondue, la suivante vient. Une demande d'un
 * sous-agent dit son nom avant le titre (`qui`), coupé quand il est long et entier dans sa bulle.
 */
import { wholeWhenCut } from './help-tips.mjs';

/** Le titre de la demande. */
export function titreDe(demande) {
  if (demande?.kind === 'continuer') return 'Continuer ?';
  if (demande?.genre === 'commande') return 'Autoriser cette commande ?';
  if (demande?.genre === 'web') return 'Autoriser cette page ?';
  if (demande?.genre === 'recherche') return 'Autoriser cette recherche ?';
  if (demande?.genre === 'lecture')
    return demande.lieu === 'partout' ? 'Autoriser la lecture sur tout l’ordinateur ?' : 'Autoriser cette lecture ?';
  if (demande?.lieu === 'partout') return 'Autoriser l’écriture sur tout l’ordinateur ?';
  return 'Autoriser cette écriture ?';
}

/** (21/12) Qui demande : le nom du sous-agent qui pose la question, sinon '' (Moodix AI lui-même). */
export function quiDemande(demande) {
  return typeof demande?.qui === 'string' ? demande.qui.trim() : '';
}

/** (21/12) Le titre entier, tel que le lecteur d'écran le dit : « {qui} · {titre} » pour un sous-agent. */
export function titreEntier(demande) {
  const qui = quiDemande(demande);
  return qui ? `${qui} · ${titreDe(demande)}` : titreDe(demande);
}

/**
 * Pourquoi la demande est posée, dit à côté du titre (`raison` du serveur) : hors du Workspace ; sans Workspace (la
 * demande vaut alors pour tout le projet) ; une commande qui peut modifier des fichiers ; ou le niveau « Toujours
 * demander » du fournisseur, pour ce qui serait libre au niveau « Dans le Workspace ». « Continuer ? » dit les réponses
 * déjà faites.
 */
export function raisonDite(demande) {
  if (demande?.kind === 'continuer') return `${Number(demande.reponses) || 0} réponses dans ce message`;
  switch (demande?.raison) {
    case 'dehors':
      return 'Hors du Workspace';
    case 'sans-workspace':
      return demande.unique ? 'Pour tout ce projet' : 'Sans Workspace';
    case 'commande':
      return 'Peut modifier des fichiers';
    case 'niveau':
      return 'Toujours demander';
    case 'adresse':
      return 'Adresse écrite par le modèle';
    default:
      return '';
  }
}

/**
 * Le lien « Toujours autoriser… », d'après ce qu'il retiendrait (`toujours` : `commande`, `lecture-dehors`,
 * `ecriture-dehors`, `ecriture-dedans`) : la commande courte nommée, une longue dite « cette commande ».
 */
export function toujoursDit(demande) {
  if (!demande?.toujours) return '';
  if (demande.toujours === 'ecriture-dedans') return 'Toujours autoriser dans le Workspace';
  if (demande.toujours === 'site') return `Toujours autoriser ${String(demande.detail ?? '')}`;
  if (demande.toujours === 'recherche') return 'Toujours autoriser les recherches';
  if (demande.toujours !== 'commande') return 'Toujours autoriser hors du Workspace';
  const commande = String(demande.detail ?? '');
  return commande.length <= 32 && !commande.includes('\n') ? `Toujours autoriser « ${commande} »` : 'Toujours autoriser cette commande';
}

/**
 * La zone. `racine` : l'élément vide posé au-dessus de la saisie ; `repondre(tourId, id, choix)` envoie la réponse ;
 * `montree(talkId, demande)` dit si la demande de la conversation `talkId` est à l'écran ; `notice` dit une erreur.
 */
export function zoneDAccord({ racine, node, repondre, montree = () => true, notice = () => {} }) {
  /**
   * (21/12) Les demandes qui attendent, une par tour, dans l'ordre de leur arrivée : `tourId → {tourId, talkId,
   * demande, envoi}` (`envoi` : la réponse est partie, la zone ne se laisse pas cliquer deux fois).
   */
  const attentes = new Map();
  /** Celle qui est dessinée, sinon null. */
  let dessinee = null;
  racine.hidden = true;
  racine.setAttribute('role', 'alertdialog');

  /**
   * (21/12) La demande à montrer : la plus ancienne qui attend dans la conversation à l'écran. `montree` reçoit aussi la
   * demande : la vue d'un sous-agent ne montre que les siennes.
   */
  const aMontrer = () => [...attentes.values()].find(attente => montree(attente.talkId, attente.demande)) ?? null;

  /**
   * (21/12) Redessinée seulement quand la demande à montrer change : celle d'une autre conversation qui arrive ne
   * referme pas la commande ouverte par « … » de celle à l'écran.
   */
  function suivre() {
    if (aMontrer() !== dessinee) dessiner();
  }

  function dessiner() {
    const attente = aMontrer();
    dessinee = attente;
    racine.hidden = !attente;
    if (!attente) {
      racine.replaceChildren();
      return;
    }
    const { demande } = attente;
    const haut = node('div', 'agent-ask-head');
    // (21/12) Un sous-agent qui demande : son nom d'abord, coupé quand il est long, entier dans sa bulle.
    const qui = quiDemande(demande);
    if (qui) {
      const nom = node('span', 'agent-ask-who', qui);
      wholeWhenCut(nom);
      haut.append(nom, node('span', 'agent-ask-dot', '·'));
    }
    haut.append(node('span', 'agent-ask-title', titreDe(demande)));
    racine.setAttribute('aria-label', titreEntier(demande));
    const lieu = raisonDite(demande);
    if (lieu) haut.append(node('span', 'agent-ask-place', lieu));
    haut.append(node('span', 'agent-ask-space'));
    const toujours = toujoursDit(demande);
    if (toujours) {
      const lien = node('button', 'agent-ask-always', toujours);
      lien.type = 'button';
      lien.title = 'Retenu pour ce projet, dans toutes ses conversations';
      lien.onclick = () => choisir(attente, 'always');
      haut.append(lien);
    }
    const continuer = demande.kind === 'continuer';
    const refuser = node('button', 'secondary agent-ask-deny', continuer ? 'Arrêter' : 'Refuser');
    refuser.type = 'button';
    refuser.onclick = () => choisir(attente, 'deny');
    const autoriser = node('button', 'primary agent-ask-allow', continuer ? 'Continuer' : 'Autoriser');
    autoriser.type = 'button';
    autoriser.onclick = () => choisir(attente, 'allow');
    if (demande.unique) autoriser.title = 'Retenu pour ce projet, dans toutes ses conversations';
    haut.append(refuser, autoriser);
    for (const bouton of haut.querySelectorAll('button')) bouton.disabled = attente.envoi;
    // « Continuer ? » n'a pas de commande à montrer : la ligne seule.
    if (continuer) {
      racine.replaceChildren(haut);
      return;
    }
    const code = node('div', 'agent-ask-code');
    const texte = node('div', 'agent-ask-text', String(demande.detail ?? ''));
    // Une page : son site, l'adresse entière dans la bulle.
    if (demande.genre === 'web' && demande.adresse) texte.title = String(demande.adresse);
    code.append(texte);
    racine.replaceChildren(haut, code);
    // Plus de 3 lignes : coupée en fondu, « … » la montre entière, sur place.
    const entiere = () => {
      if (texte.scrollHeight <= texte.clientHeight + 1) return;
      code.classList.add('is-cut');
      const plus = node('button', 'agent-ask-more', '…');
      plus.type = 'button';
      plus.setAttribute('aria-label', demande.genre === 'commande' ? 'Voir toute la commande' : 'Voir tout le chemin');
      plus.title = plus.getAttribute('aria-label');
      plus.onclick = () => {
        code.classList.remove('is-cut');
        code.classList.add('is-whole');
        plus.remove();
      };
      code.append(plus);
    };
    globalThis.requestAnimationFrame?.(entiere) ?? entiere();
  }

  /** La réponse `choix` à la demande `attente` ; refusée par le serveur, elle est dite, la zone de nouveau libre. */
  async function choisir(attente, choix) {
    if (attente.envoi || attentes.get(attente.tourId) !== attente) return;
    attente.envoi = true;
    if (attente === dessinee) dessiner();
    try {
      await repondre(attente.tourId, attente.demande.id, choix);
    } catch (error) {
      attente.envoi = false;
      notice(error?.message ?? String(error));
      if (attente === dessinee) dessiner();
    }
  }

  return {
    /** Le tour `tourId` attend l'accord `demande` (une même demande redite ne change rien). */
    montrer({ tourId, talkId, demande }) {
      if (demande?.kind !== 'accord' && demande?.kind !== 'continuer') return;
      const deja = attentes.get(tourId);
      if (deja?.demande.id === demande.id) return;
      // Une nouvelle demande du même tour prend la place de l'ancienne, à la fin de la file : elle arrive maintenant.
      attentes.delete(tourId);
      attentes.set(tourId, { tourId, talkId, demande, envoi: false });
      suivre();
    },
    /** Le tour `tourId` n'attend plus d'accord (répondu ici ou ailleurs, arrêté, fini) ; sans tour : toute demande. */
    retirer(tourId) {
      if (tourId) attentes.delete(tourId);
      else attentes.clear();
      suivre();
    },
    /** La conversation à l'écran a changé : la zone suit. */
    suivre,
    /** Ce qui est demandé à l'écran maintenant (les essais). */
    enCours: () => dessinee,
    /** (21/12) Toutes les demandes qui attendent, de la plus ancienne à la dernière (les essais). */
    attentes: () => [...attentes.values()],
  };
}
