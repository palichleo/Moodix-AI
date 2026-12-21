/**
 * La puce Workspace dans la saisie (20/12) : le dossier que Moodix AI lit et modifie pour toutes les conversations du
 * projet. Jamais grisée ; montrée seulement quand la capacité Agent est allumée (éteinte, elle ne sert à rien).
 * Son menu dit le dossier et son chemin, « Choisir un autre dossier… », « Retirer le Workspace » (l'agent travaille
 * alors sur tout l'ordinateur), en une phrase que ce n'est pas le dossier des créations, et les accords retenus
 * pour le projet, chacun retirable.
 *
 * Le serveur garde tout : `GET /api/agent?project=…`, `POST /api/agent/workspace`, `POST /api/agent/accords/forget`.
 */
import { closePopup, openPopup } from './glass-menu.mjs';

/** Un accord retenu, comme le menu le dit. */
export function accordDit(retenu) {
  if (retenu?.genre === 'commande') return retenu.commande;
  if (retenu?.genre === 'site') return retenu.commande ? `Pages de ${retenu.commande}` : '';
  if (retenu?.genre === 'recherche') return 'Chercher sur le web';
  return (
    {
      'lecture-dehors': 'Lire hors du Workspace',
      'lecture-partout': 'Lire sur tout l’ordinateur',
      'ecriture-dedans': 'Écrire dans le Workspace',
      'ecriture-dehors': 'Écrire hors du Workspace',
      'ecriture-partout': 'Écrire sur tout l’ordinateur',
    }[retenu?.genre] ?? ''
  );
}

/** Ce que la puce dit : le nom du dossier, ou « Workspace » quand il n'y en a pas. */
export const puceDite = vue => vue?.workspace?.name || 'Workspace';

/**
 * Un modèle distant travaille avec l'agent : ce qu'il lit part chez son service. L'annonce pour ce dossier et ce
 * service (`{service, dossier, phrase, faite}`), rien quand il n'y a rien à dire (l'Agent éteint, un modèle de cet
 * ordinateur ou de la maison). `faite` : déjà dite une fois, elle ne se redit pas.
 */
export function annonceDistante(vue, remote) {
  if (vue?.agent !== true || !remote || remote.leaves === false) return null;
  const service = String(remote.host || remote.name || '').trim();
  if (!service) return null;
  const dossier = vue.workspace?.path ?? '',
    nom = remote.name || service,
    ou = vue.workspace ? `dans « ${vue.workspace.name} »` : 'sur cet ordinateur';
  const faite = (Array.isArray(vue.avertis) ? vue.avertis : []).some(a => a?.service === service && (a.dossier ?? '') === dossier);
  return { service, dossier, faite, phrase: `Avec ${nom}, ce que Moodix AI lit ${ou} part chez ce service.` };
}

export function setupWorkspace({
  $,
  api,
  node,
  icon = () => node('span'),
  getProject,
  getStatus = () => null,
  notice = () => {},
  onChange = () => {},
}) {
  const bouton = $('workspace-choice'),
    texte = $('workspace-choice-text'),
    marque = $('workspace-choice-remote'),
    menu = $('workspace-menu'),
    page = bouton.ownerDocument;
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
        ? `Workspace · ${vue.workspace.path}${vue.workspace.exists === false ? ' (ce dossier n’existe plus)' : ''}`
        : 'Aucun Workspace : Moodix AI travaille sur tout l’ordinateur') + (annonce?.faite ? `\n${annonce.phrase}` : '');
  }

  /** Avant un message : un modèle distant pas encore annoncé pour ce dossier et ce service l'est, une fois. */
  async function avertir() {
    const annonce = annonceDistante(vue, getStatus()?.remote);
    if (!annonce || annonce.faite) return;
    notice(annonce.phrase);
    try {
      vue = await (await api('agent/averti', { project: getProject(), service: annonce.service, path: annonce.dossier || null })).json();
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
    if (!menu.hidden) dessinerLeMenu();
    onChange(vue);
  }

  async function faire(route, corps) {
    if (travail) return;
    travail = true;
    dessinerLeMenu();
    try {
      vue = await (await api(route, corps)).json();
      dessinerLaPuce();
      onChange(vue);
    } catch (error) {
      notice(error?.message ?? String(error));
    } finally {
      travail = false;
      if (!menu.hidden) dessinerLeMenu();
    }
  }

  async function choisirUnDossier() {
    let chemin = '';
    try {
      chemin = (await (await api('files/choose', { kind: 'directory', initialPath: vue?.workspace?.path ?? '' })).json()).path || '';
    } catch (error) {
      notice(error?.message ?? String(error));
      return;
    }
    if (chemin) await faire('agent/workspace', { project: getProject(), path: chemin });
  }

  function ligne(classe, contenu, action, aide = '') {
    const element = node('button', `workspace-menu-item ${classe}`);
    element.type = 'button';
    element.append(...contenu);
    if (aide) element.title = aide;
    element.disabled = travail;
    element.onclick = action;
    return element;
  }

  function dessinerLeMenu() {
    const parties = [];
    const tete = node('div', 'workspace-menu-head');
    if (vue?.workspace) {
      const nom = node('span', 'workspace-menu-name', vue.workspace.name);
      const chemin = node('span', 'workspace-menu-path', vue.workspace.path);
      chemin.title = vue.workspace.path;
      tete.append(nom, chemin);
      if (vue.workspace.exists === false) tete.append(node('span', 'workspace-menu-missing', 'Ce dossier n’existe plus.'));
    } else {
      tete.append(
        node('span', 'workspace-menu-name', 'Aucun Workspace'),
        node('span', 'workspace-menu-path', 'Moodix AI travaille sur tout l’ordinateur.'),
      );
    }
    parties.push(tete);
    parties.push(
      ligne('', [icon('folder'), node('span', '', vue?.workspace ? 'Choisir un autre dossier…' : 'Choisir un dossier…')], () =>
        void choisirUnDossier(),
      ),
    );
    if (vue?.workspace)
      parties.push(
        ligne('', [icon('close'), node('span', '', 'Retirer le Workspace')], () =>
          void faire('agent/workspace', { project: getProject(), path: null }),
        ),
      );
    parties.push(node('p', 'workspace-menu-note', 'Vos créations restent dans le projet : ce dossier ne reçoit pas les médias.'));
    const retenus = Array.isArray(vue?.retenus) ? vue.retenus.filter(accordDit) : [];
    if (retenus.length) {
      const titre = node('p', 'workspace-menu-section', 'Toujours autorisé');
      const liste = node('ul', 'workspace-menu-accords');
      for (const retenu of retenus) {
        const item = node('li', 'workspace-menu-accord');
        const nom = node('span', retenu.genre === 'commande' ? 'workspace-menu-command' : '', accordDit(retenu));
        nom.title = accordDit(retenu);
        const retirer = node('button', 'workspace-menu-forget');
        retirer.type = 'button';
        retirer.append(icon('close'));
        retirer.setAttribute('aria-label', `Ne plus autoriser : ${accordDit(retenu)}`);
        retirer.title = 'Ne plus autoriser';
        retirer.disabled = travail;
        retirer.onclick = () => void faire('agent/accords/forget', { project: getProject(), ...retenu });
        item.append(nom, retirer);
        liste.append(item);
      }
      parties.push(titre, liste);
    }
    menu.replaceChildren(...parties);
  }

  const dehors = event => {
    if (![menu, bouton].some(partie => partie.contains(event.target))) fermer();
  };
  const touches = event => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    fermer({ revenir: true });
  };
  function fermer({ revenir = false } = {}) {
    if (menu.hidden) return;
    closePopup(menu);
    menu.replaceChildren();
    bouton.setAttribute('aria-expanded', 'false');
    page.removeEventListener('pointerdown', dehors, true);
    page.removeEventListener('keydown', touches, true);
    if (revenir) bouton.focus();
  }
  function ouvrir() {
    if (!menu.hidden) return;
    menu.hidden = false;
    bouton.setAttribute('aria-expanded', 'true');
    dessinerLeMenu();
    openPopup(menu, bouton, { align: 'start', prefer: 'above' });
    page.addEventListener('pointerdown', dehors, true);
    page.addEventListener('keydown', touches, true);
    menu.querySelector('button')?.focus?.();
    void lire();
  }
  bouton.onclick = () => (menu.hidden ? ouvrir() : fermer());
  bouton.hidden = true;

  return {
    /** Le projet montré a changé, ou la capacité Agent : la puce se relit. */
    lire,
    avertir,
    /** Le modèle choisi a changé : la marque du service suit. */
    peindre: () => dessinerLaPuce(),
    vue: () => vue,
    fermer,
  };
}
