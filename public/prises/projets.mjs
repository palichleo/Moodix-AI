/**
 * Les prises des autres projets, à côté de la bobine : la section PROJETS du filtre des Archives (filtres.mjs), dans un panneau
 * contre son bouton. Tant qu'elle montre le projet où l'on est, rien n'est lu de plus.
 */
import { projectLabel } from '../project-navigation.mjs';
import { ouvrir, panneau } from '../composants/panneau.mjs';
import { dessin } from './dessins.mjs';
import { conversationsDe, setupFiltres } from './filtres.mjs';
import { setVar } from './grille.mjs';
import { SECTIONS } from './rangees.mjs';
import { imageDe } from './tuile.mjs';

/**
 * `project()` : le projet où l'on est ; `projects()` : tous ; `titleOf(id)` : le nom d'une conversation ; `runs()` : les prises du
 * projet ; `passe(record)` : ce que la sorte et la recherche laissent, compté à côté de chaque projet ; `change()` : d'autres
 * prises à montrer ; `notice`.
 */
export function projetsDesPrises({ api, node, project, projects, titleOf, runs, passe, change, notice }) {
  const sections = node('div', 'library-sections'),
    element = panneau({ nom: 'Projets montrés', classe: 'filtre-projets' }),
    a = {
      $: id => (id === 'library-sections' ? sections : element),
      sections: SECTIONS.filter(section => section.id === 'projects'),
      node,
      icon: dessin,
      setVar,
      pictureOf: imageDe,
      projects,
      titleOf,
      projectName: id => projectLabel(projects().find(projet => projet.id === id)),
      filter: { projects: null, conversations: null },
      narrowed: new Set(),
      talks: new Map(),
      talksIn: new Map(),
      runs: [],
      changed() {
        peindre();
        dire();
        change();
      },
    };
  setupFiltres(a);
  element.append(sections);
  let bouton = null,
    ici = null,
    demande = 0;
  const projetDe = record => record.projectId || project();
  /** Un autre projet s'est ouvert : le filtre y revient. */
  function suivre() {
    if (ici === project()) return;
    ici = project();
    a.filter.projects = new Set([ici]);
    a.dropTalks();
  }
  /** Le projet où l'on est, entier, et lui seul. */
  function seul() {
    suivre();
    return !a.filter.conversations?.size && a.filter.projects?.size === 1 && a.filter.projects.has(ici);
  }
  /** Toutes les prises : celles du projet telles que le Studio les a, les autres telles que les Archives les lisent. */
  function toutes() {
    const siennes = new Map((runs() ?? []).map(record => [record.id, record])),
      autres = a.runs.filter(record => projetDe(record) !== project() && !siennes.has(record.id));
    return [...siennes.values(), ...autres].sort((une, autre) => String(autre.createdAt ?? '').localeCompare(String(une.createdAt ?? '')));
  }
  function peindre() {
    const counts = { projects: new Map(), conversations: new Map() },
      compter = (carte, cle) => carte.set(cle, (carte.get(cle) ?? 0) + 1);
    for (const record of toutes())
      if (passe(record)) {
        compter(counts.projects, projetDe(record));
        compter(counts.conversations, record.conversationId);
      }
    a.paintProjects(counts, a.projectOrder());
  }
  function dire() {
    if (!bouton) return;
    const defaut = seul(),
      noms = [...(a.filter.projects ?? [])].map(a.projectName),
      dit = !noms.length ? 'Prises de tous les projets' : noms.length === 1 ? 'Prises de « ' + noms[0] + ' »' : 'Prises de ' + noms.length + ' projets';
    bouton.title = dit;
    bouton.setAttribute('aria-label', dit);
    bouton.classList.toggle('is-active', !defaut);
  }
  async function lire() {
    const mienne = ++demande;
    try {
      const { runs: lues = [] } = await (await api('library?images=0')).json();
      if (mienne !== demande) return;
      a.runs = lues;
      Object.assign(a, conversationsDe(lues));
      a.dropTalks();
      peindre();
      if (!seul()) change();
    } catch (erreur) {
      notice('Prises des autres projets illisibles : ' + erreur.message);
    }
  }
  return {
    /** Le bouton du filtre, dans la tête des Prises ; refait avec elle. */
    bouton() {
      bouton = node('button', 'bouton-icone montage-projets');
      bouton.type = 'button';
      bouton.setAttribute('aria-haspopup', 'dialog');
      bouton.append(dessin('regl'));
      const mien = bouton;
      bouton.onclick = () => {
        suivre();
        peindre();
        ouvrir(element, mien, { aligne: 'end', ferme: () => element.remove() });
        void lire();
      };
      dire();
      return bouton;
    },
    seul,
    /** Celles que le filtre montre, la plus récente d'abord. */
    montrees() {
      if (seul()) return runs() ?? [];
      const { projects: choisis, conversations } = a.filter;
      return toutes().filter(
        record =>
          (!choisis || choisis.has(projetDe(record))) &&
          (!a.narrowed.has(projetDe(record)) || conversations.has(record.conversationId)),
      );
    },
    /** Les prises ont changé, ou un autre projet s'est ouvert. */
    relire() {
      dire();
      if (!seul()) void lire();
    },
  };
}
