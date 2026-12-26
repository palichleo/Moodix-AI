/**
 * Le dossier dans la saisie (20/12) : celui que Moodix AI lit et modifie pour toutes les conversations du projet. Jamais
 * grisé ; montré seulement quand la capacité Agent est allumée (éteinte, il ne sert à rien). Son panneau dit le dossier
 * et son chemin, en change ou le retire (l'agent travaille alors sur tout l'ordinateur), et montre les accords retenus
 * pour le projet, chacun retirable.
 *
 * Le serveur garde tout : `GET /api/agent?project=…`, `POST /api/agent/workspace`, `POST /api/agent/accords/forget`.
 */
import { boutonIcone } from './composants/bouton.mjs';
import { icone, noeud } from './composants/noeud.mjs';
import { basculer, fermer as fermerLePanneau, ouvertIci, panneau, replacer } from './composants/panneau.mjs';

const SANS = 'Moodix travaille sur tout l’ordinateur.',
  CREATIONS = 'Vos créations restent dans le projet, jamais dans ce dossier.';

/** Un accord retenu, comme le menu le dit. */
export function accordDit(retenu) {
  if (retenu?.genre === 'commande') return retenu.commande;
  if (retenu?.genre === 'site') return retenu.commande ? `Pages de ${retenu.commande}` : '';
  if (retenu?.genre === 'recherche') return 'Chercher sur le web';
  if (retenu?.genre === 'conversations') return 'Chercher dans vos conversations';
  if (retenu?.genre === 'lecture-dossier') return `Lire dans ${retenu.commande}`;
  if (retenu?.genre === 'ecriture-dossier') return `Écrire dans ${retenu.commande}`;
  return (
    {
      'lecture-dehors': 'Lire hors du dossier',
      'lecture-partout': 'Lire sur tout l’ordinateur',
      'ecriture-dedans': 'Écrire dans le dossier',
      'ecriture-dehors': 'Écrire hors du dossier',
      'ecriture-partout': 'Écrire sur tout l’ordinateur',
    }[retenu?.genre] ?? ''
  );
}

/** Ce que la puce dit : le nom du dossier, ou « Dossier » quand il n'y en a pas. */
export const puceDite = vue => vue?.workspace?.name || 'Dossier';

/**
 * Un modèle distant : ce que l'agent lit part chez son service, et une copie réduite de vos créations s'il voit les
 * images. L'annonce pour ce dossier et ce service (`{service, dossier, images, phrase, faite}`), rien quand il n'y a rien
 * à dire (un modèle de cet ordinateur ; l'Agent éteint et un modèle qui ne voit pas). `dossier` : null, l'Agent éteint.
 * `faite` : déjà dite une fois, elle ne se redit pas ; tant que les copies n'ont pas été dites, le serveur les garde ici.
 */
export function annonceDistante(vue, remote) {
  const agent = vue?.agent === true,
    images = remote?.vision === true;
  if (!vue || !remote || remote.leaves === false || !(agent || images)) return null;
  const service = String(remote.host || remote.name || '').trim();
  if (!service) return null;
  const dossier = agent ? (vue.workspace?.path ?? '') : null,
    nom = remote.name || service,
    ou = vue.workspace ? `dans « ${vue.workspace.name} »` : 'sur cet ordinateur';
  const dites = (Array.isArray(vue.avertis) ? vue.avertis : []).filter(a => a?.service === service),
    faite = (!agent || dites.some(a => a.dossier === dossier)) && (!images || dites.some(a => a.images === true)),
    part = [agent && `ce que Moodix AI lit ${ou}`, images && 'une copie réduite de vos créations'].filter(Boolean);
  return { service, dossier, images, faite, phrase: `Avec ${nom}, ${part.join(' et ')} ${part.length > 1 ? 'partent' : 'part'} chez ce service.` };
}

export function setupWorkspace({
  $,
  api,
  getProject,
  getStatus = () => null,
  notice = () => {},
  onChange = () => {},
}) {
  const bouton = $('workspace-choice'),
    texte = $('workspace-choice-text'),
    marque = $('workspace-choice-remote');
  /** Ce que le serveur dit de l'agent pour le projet montré. */
  let vue = null,
    lu = null,
    travail = false;

  function dessinerLaPuce() {
    const allume = vue?.agent === true;
    bouton.hidden = !allume;
    if (!allume) return;
    texte.textContent = puceDite(vue);
    bouton.classList.toggle('is-none', !vue.workspace);
    bouton.classList.toggle('is-missing', vue.workspace?.exists === false);
    const annonce = annonceDistante(vue, getStatus()?.remote);
    if (marque) marque.hidden = !annonce?.faite;
    bouton.title =
      (vue.workspace
        ? `Le dossier du projet : ${vue.workspace.path}${vue.workspace.exists === false ? ' (ce dossier n’existe plus)' : ''}`
        : `Aucun dossier : ${SANS}`) + (annonce?.faite ? `\n${annonce.phrase}` : '');
  }

  /** Avant un message : un modèle distant pas encore annoncé pour ce dossier et ce service l'est, une fois. */
  async function avertir() {
    const annonce = annonceDistante(vue, getStatus()?.remote);
    if (!annonce || annonce.faite) return;
    notice(annonce.phrase);
    try {
      const { service, dossier, images } = annonce;
      vue = await (await api('agent/averti', { project: getProject(), service, images, ...(dossier !== null && { path: dossier || null }) })).json();
    } catch {
      // Pas retenue : elle sera redite au message suivant.
    }
    dessinerLaPuce();
  }

  /** Relit ce que le serveur dit pour le projet montré. */
  async function lire() {
    const projet = getProject();
    lu = projet;
    try {
      const recu = await (await api(`agent?project=${encodeURIComponent(projet)}`)).json();
      if (lu !== projet) return;
      vue = recu;
    } catch {
      vue = null;
    }
    dessinerLaPuce();
    if (ouvertIci(menu)) dessinerLeMenu();
    onChange(vue);
  }

  /** Vrai : le serveur l'a gardé. */
  async function faire(route, corps) {
    if (travail) return false;
    travail = true;
    dessinerLeMenu();
    try {
      vue = await (await api(route, corps)).json();
      dessinerLaPuce();
      onChange(vue);
      return true;
    } catch (error) {
      notice(error?.message ?? String(error));
      return false;
    } finally {
      travail = false;
      if (ouvertIci(menu)) dessinerLeMenu();
    }
  }

  /** Le sélecteur de Windows, puis ce dossier pour le projet montré. Vrai : c'est fait. */
  async function choisirUnDossier() {
    let chemin = '';
    try {
      chemin = (await (await api('files/choose', { kind: 'directory', initialPath: vue?.workspace?.path ?? '' })).json()).path || '';
    } catch (error) {
      notice(error?.message ?? String(error));
      return false;
    }
    return Boolean(chemin) && faire('agent/workspace', { project: getProject(), path: chemin });
  }

  // ---------- son panneau, contre la puce
  const menu = panneau({ nom: 'Dossier', classe: 'menu-dossier' });
  /** La place de l'accord dont la croix vient d'être pressée : le clavier y retourne. */
  let retire = null;
  /** La liste des accords se fond en bas tant qu'il en reste plus bas. */
  const fondre = liste => liste.toggleAttribute('data-more', liste.scrollHeight - liste.scrollTop - liste.clientHeight > 1);
  /** Une icône du panneau : éteinte pendant qu'un choix se garde. */
  const geste = (dessin, nom, action, bulle = nom, taille = '') => {
    const element = boutonIcone({ icone: dessin, nom, action, taille });
    element.dataset.tip = bulle;
    element.disabled = travail;
    return element;
  };
  const partie = (...enfants) => noeud('div', { classe: 'panneau-partie' }, ...enfants);
  function dessinerLeMenu() {
    const tenu = menu.contains(document.activeElement),
      haut = menu.querySelector('.menu-dossier-accords')?.scrollTop ?? 0,
      dossier = vue?.workspace,
      retenus = (Array.isArray(vue?.retenus) ? vue.retenus : []).filter(accordDit),
      parties = [];
    if (dossier)
      parties.push(
        noeud(
          'div',
          { classe: 'panneau-tete' },
          noeud(
            'span',
            { classe: 'menu-dossier-nom' },
            noeud('span', { classe: 'coupe', texte: dossier.name }),
            noeud('span', { classe: 'coupe mono', texte: dossier.path, title: dossier.path }),
            dossier.exists === false && noeud('span', { texte: 'Ce dossier n’existe plus.' }),
          ),
          geste('dossierp', 'Changer de dossier', () => void choisirUnDossier(), `Changer de dossier. ${CREATIONS}`),
          geste('x', 'Retirer ce dossier', () => void faire('agent/workspace', { project: getProject(), path: null }), `Retirer ce dossier : ${SANS}`),
        ),
      );
    else {
      const choisir = noeud(
        'button',
        { classe: 'menu-dossier-choisir', type: 'button', onclick: () => void choisirUnDossier(), data: { tip: `Aujourd’hui, ${SANS} ${CREATIONS}` } },
        icone('dossierp'),
        'Choisir un dossier',
      );
      choisir.disabled = travail;
      parties.push(choisir);
    }
    if (retenus.length) {
      const liste = noeud(
        'div',
        { classe: 'menu-dossier-accords', onscroll: () => fondre(liste) },
        ...retenus.map((retenu, place) =>
          noeud(
            'div',
            { classe: 'menu-dossier-accord' },
            noeud('span', { classe: retenu.genre === 'commande' ? 'coupe mono' : 'coupe', texte: accordDit(retenu), title: accordDit(retenu) }),
            geste('x', `Ne plus autoriser : ${accordDit(retenu)}`, () => ((retire = place), void faire('agent/accords/forget', { project: getProject(), ...retenu })), 'Ne plus autoriser', 'petite'),
          ),
        ),
      );
      parties.push(partie(noeud('p', { classe: 'intitule', texte: 'Toujours autorisé' }), liste));
    }
    menu.replaceChildren(...parties);
    // (Redessiné : le clavier reste dedans, et le panneau contre la puce.)
    if (tenu) menu.querySelector('button')?.focus();
    replacer(menu, bouton);
    // La liste reste où elle était ; après une croix pressée, le clavier prend celle qui est montée à sa place.
    const liste = menu.querySelector('.menu-dossier-accords');
    if (liste) {
      liste.scrollTop = haut;
      fondre(liste);
    }
    if (retire === null || travail) return;
    const croix = liste?.querySelectorAll('button') ?? [];
    (croix[Math.min(retire, croix.length - 1)] ?? menu.querySelector('button'))?.focus({ preventScroll: true });
    retire = null;
  }
  const fermer = () => fermerLePanneau(menu);
  bouton.onclick = () => {
    if (!ouvertIci(menu)) dessinerLeMenu();
    basculer(menu, bouton, { ecart: 12, prefere: 'above' });
    if (!ouvertIci(menu)) return;
    menu.querySelector('button')?.focus({ preventScroll: true });
    const liste = menu.querySelector('.menu-dossier-accords');
    if (liste) fondre(liste);
    void lire();
  };
  bouton.hidden = true;

  return {
    /** Le projet montré a changé, ou la capacité Agent : la puce se relit. */
    lire,
    avertir,
    /** Le modèle choisi a changé : la marque du service suit. */
    peindre: () => dessinerLaPuce(),
    vue: () => vue,
    choisir: choisirUnDossier,
    fermer,
  };
}
