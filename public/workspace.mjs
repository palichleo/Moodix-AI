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
  if (retenu?.genre === 'ecriture-dehors') return 'Écrire hors du Workspace';
  if (retenu?.genre === 'ecriture-partout') return 'Écrire sur tout l’ordinateur';
  return '';
}

/** Ce que la puce dit : le nom du dossier, ou « Workspace » quand il n'y en a pas. */
export const puceDite = vue => vue?.workspace?.name || 'Workspace';

export function setupWorkspace({ $, api, node, icon = () => node('span'), getProject, notice = () => {}, onChange = () => {} }) {
  const bouton = $('workspace-choice'),
    texte = $('workspace-choice-text'),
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
    bouton.title = vue.workspace
      ? `Workspace · ${vue.workspace.path}${vue.workspace.exists === false ? ' (ce dossier n’existe plus)' : ''}`
      : 'Aucun Workspace : Moodix AI travaille sur tout l’ordinateur';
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
    vue: () => vue,
    fermer,
  };
}
