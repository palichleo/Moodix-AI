/**
 * Les Autorisations (Paramètres › Moodix AI, à la place de la carte « Capacités » ; maquette « Autorisations » validée
 * par Léo le 21/12, claude_design/maquette-autorisations) : ce que Moodix AI fait sans vous demander, fournisseur par
 * fournisseur. Deux cartes-onglets (Création, Agent, chacune avec sa petite vidéo, en CSS), puis une pastille par
 * fournisseur connecté, chacune avec son menu. Le sens des choix n'est écrit que dans le menu ouvert.
 *
 * - Agent : « Vos LLM locaux », puis un fournisseur par compte connecté dans l'ordre de l'onglet Cloud (ChatGPT, Claude,
 *   OpenRouter, puis chaque service à son adresse), puis un serveur sur cet ordinateur. Trois niveaux ; le serveur
 *   garde ceux qui ont été réglés (`niveaux` de GET /api/agent), un fournisseur jamais réglé est à son défaut (« Dans le
 *   Workspace » s'il est sur cet ordinateur ou la maison, sinon « Toujours demander »). La clé d'un fournisseur vient
 *   du serveur (`fournisseur` de chaque connexion), jamais recalculée ici.
 * - Création : « Vos modèles locaux » (deux niveaux, le réglage de la génération), puis chaque compte qui crée, sans
 *   menu : une création cloud demande toujours, avec son prix.
 * - Création et Agent sont toujours actifs. L'option cachée de Léo : un clic droit sur une carte ouvre « Désactiver »
 *   (ou « Activer ») ; une capacité désactivée a sa carte grisée ; l'une des deux reste active.
 */
import { accountsOf } from './cloud-settings.mjs';
import { closePopup, openPopup } from './glass-menu.mjs';
import { wholeWhenCut } from './help-tips.mjs';

/** Les trois niveaux de l'agent, leur pictogramme (1 : pointillé, 2 : plein, 3 : tout plein) et leur ligne grise. */
export const NIVEAUX_AGENT = Object.freeze([
  { id: 'toujours-demander', nom: 'Toujours demander', aide: 'Il demande, sauf pour lire le projet', picto: 1 },
  { id: 'workspace', nom: 'Dans le Workspace', aide: 'Libre dans le projet, sauf les commandes', picto: 2 },
  { id: 'tout-autoriser', nom: 'Tout autoriser', aide: 'Il ne demande plus rien', picto: 3 },
]);
/** Les deux niveaux de la Création locale. */
export const NIVEAUX_CREATION = Object.freeze([
  { id: 'toujours-demander', nom: 'Toujours demander', aide: 'Rien ne part sans Générer', picto: 1 },
  { id: 'tout-autoriser', nom: 'Tout autoriser', aide: 'Il lance seul, sauf vidéo nouvelle et son', picto: 3 },
]);

/** Le niveau d'un fournisseur jamais réglé. */
export const niveauParDefaut = proche => (proche ? 'workspace' : 'toujours-demander');

/** Un service à une adresse, d'après sa connexion (la clé et « proche » dits par le serveur). */
function service(item) {
  const cle = String(item?.fournisseur ?? '');
  return {
    cle,
    nom: String(item?.name ?? ''),
    adresse: item?.proche === true ? cle.replace(/^service:/, '') : '',
    proche: item?.proche === true,
  };
}

/**
 * Les fournisseurs de l'agent, dans l'ordre : vos LLM locaux, les comptes connectés de l'onglet Cloud (ChatGPT,
 * Claude, OpenRouter, puis les services à une adresse), puis les serveurs de cet ordinateur (que l'onglet Cloud ne
 * montre pas). Un fournisseur par clé : deux modèles d'un même service n'en font qu'un.
 * `{ cle, nom, adresse, proche }`.
 */
export function fournisseursAgent({ remote = null, cloud = null } = {}) {
  const liste = [{ cle: 'local', nom: 'Vos LLM locaux', adresse: '', proche: true }],
    vus = new Set(['local']);
  const ajouter = fournisseur => {
    if (!fournisseur.cle || vus.has(fournisseur.cle)) return;
    vus.add(fournisseur.cle);
    liste.push(fournisseur);
  };
  for (const compte of accountsOf({ cloud, remote }).mine) {
    if (compte.kind === 'provider') ajouter({ cle: compte.id, nom: compte.name, adresse: '', proche: false });
    else if (compte.kind === 'service') ajouter(service(compte.service));
  }
  for (const item of remote?.connections ?? []) if (String(item?.fournisseur ?? '').startsWith('service:')) ajouter(service(item));
  return liste;
}

/** Les fournisseurs de la Création : vos modèles locaux, puis chaque compte connecté qui crée (sans menu). */
export function fournisseursCreation({ remote = null, cloud = null } = {}) {
  const liste = [{ cle: 'local', nom: 'Vos modèles locaux', fixe: false }];
  for (const compte of accountsOf({ cloud, remote }).mine)
    if (compte.cloud?.creations === true) liste.push({ cle: compte.id, nom: compte.name, fixe: true });
  return liste;
}

/** Le niveau de l'agent pour `fournisseur`, d'après ce que le serveur garde (`niveaux`). */
export function niveauAgent(fournisseur, niveaux = {}) {
  const garde = niveaux?.[fournisseur.cle];
  return NIVEAUX_AGENT.some(niveau => niveau.id === garde) ? garde : niveauParDefaut(fournisseur.proche);
}

// ------------------------------------------------------------------ les dessins de la maquette

const SVG = 'viewBox="0 0 18 18" fill="none" stroke="currentColor" aria-hidden="true"';
/** Le pictogramme d'un niveau : le grand carré est l'ordinateur, le petit le Workspace ; plein, il y agit seul. */
export function pictogramme(picto, trait = 1.3) {
  const petit =
    picto === 1
      ? '<rect x="5.5" y="5.5" width="7" height="7" rx="1.5" stroke-dasharray="2 1.6"></rect>'
      : '<rect x="5.5" y="5.5" width="7" height="7" rx="1.5" fill="currentColor"></rect>';
  const grand =
    picto === 3
      ? '<rect x="1.5" y="1.5" width="15" height="15" rx="2.5" fill="currentColor" fill-opacity="0.35"></rect>'
      : '<rect x="1.5" y="1.5" width="15" height="15" rx="2.5"></rect>';
  return `<svg ${SVG} stroke-width="${trait}">${grand}${petit}</svg>`;
}
const CADENAS =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"></rect><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"></path></svg>';
const CHEVRON =
  '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="m2 3.5 3 3 3-3"></path></svg>';
const ICONES = {
  creation:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5"></rect><path d="m2.5 11 3.5-3.5 2.5 2.5 2-2 3 3"></path></svg>',
  agent:
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="m5.5 5-3 3 3 3M10.5 5l3 3-3 3M9 3.5 7 12.5"></path></svg>',
};

/** Les carrés du coucher de soleil de la vidéo Création (36 × 10), leur couleur et leur décalage (maquette). */
export function mosaique() {
  const bandes = ['#2a2440', '#3b3150', '#57405a', '#7a5262', '#9c6566', '#c27f66', '#5b4a3c', '#3a3029', '#261f1b', '#191512'];
  const carres = [];
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < 36; c++) {
      const d2 = (c - 25) * (c - 25) + (r - 4.6) * (r - 4.6) * 1.6;
      const couleur = r < 6 && d2 < 6 ? '#f2c77e' : r < 6 && d2 < 15 ? '#e3a56f' : bandes[r];
      carres.push({ couleur, decalage: (((c * 7 + r * 13) % 23) * 0.06).toFixed(2) + 's' });
    }
  return carres;
}
const CODE = { kw: '#c9a6e8', fn: '#e6b873', tx: 'rgba(238,232,222,0.55)', st: '#8fc99a', cm: 'rgba(238,232,222,0.22)' };
/** Les sept lignes de code de la vidéo Agent : leur retrait et leurs morceaux (largeur, couleur). */
const LIGNES = [
  [0, [[32, CODE.kw], [60, CODE.fn], [24, CODE.tx]]],
  [0, [[46, CODE.cm], [80, CODE.cm]]],
  [0, [[32, CODE.kw], [52, CODE.fn], [36, CODE.tx]]],
  [16, [[26, CODE.kw], [42, CODE.tx], [70, CODE.st]]],
  [16, [[52, CODE.fn], [34, CODE.tx], [40, CODE.tx]]],
  [32, [[40, CODE.tx], [84, CODE.st]]],
  [16, [[22, CODE.kw], [56, CODE.tx]]],
];
/** Les six fichiers de l'arborescence : retrait, largeur, couleur. */
const ARBRE = [[0, 34, '#c9a6e8'], [7, 28, '#a39f99'], [7, 24, '#a39f99'], [7, 32, '#e6b873'], [0, 26, '#c9a6e8'], [7, 30, '#8fc99a']];

// ------------------------------------------------------------------ le bloc

/**
 * Le bloc, dans `racine` (vide). `donnees()` : `{ vue, remote, cloud, creationLocale }` (la vue de GET /api/agent, les
 * connexions de Moodix AI, les comptes de Cloud, le niveau de la Création locale). `reglerAgent(cle, niveau)`,
 * `reglerCreation(niveau)`, `basculer(capacite, active)` : ce qu'un choix demande au serveur.
 */
export function setupAutorisations({ racine, node, donnees, reglerAgent, reglerCreation, basculer }) {
  const page = racine.ownerDocument ?? globalThis.document;
  let mode = 'agent',
    menu = null;
  racine.classList?.add?.('autorisations');
  const dessin = (classe, svg) => {
    const element = node('span', classe);
    element.innerHTML = svg;
    return element;
  };
  // (Par le style de l'élément : la page refuse un attribut `style`, Content-Security-Policy.)
  const style = (element, valeurs) => {
    Object.assign(element.style, valeurs);
    return element;
  };

  // Les deux cartes : la vidéo (112 px), puis le nom.
  const onglets = node('div', 'autorisations-onglets');
  onglets.setAttribute('role', 'tablist');
  onglets.setAttribute('aria-label', 'Autorisations');
  const panneau = node('div', 'autorisations-pastilles');
  panneau.setAttribute('role', 'tabpanel');
  panneau.id = 'autorisations-pastilles';
  function carte(capacite, nom, video) {
    const bouton = node('button', 'autorisations-carte');
    bouton.type = 'button';
    bouton.id = 'autorisations-' + capacite;
    bouton.dataset.capacite = capacite;
    bouton.setAttribute('role', 'tab');
    bouton.setAttribute('aria-controls', panneau.id);
    const titre = node('span', 'autorisations-carte-nom');
    titre.append(dessin('autorisations-carte-icone', ICONES[capacite]), node('span', '', nom));
    bouton.append(video, titre);
    bouton.onclick = () => {
      if (mode === capacite) return;
      mode = capacite;
      fermerMenu();
      peindre();
    };
    bouton.addEventListener('contextmenu', event => {
      event.preventDefault?.();
      menuCache(capacite, bouton);
    });
    return bouton;
  }
  const videoCreation = node('span', 'autorisations-video is-creation');
  const grille = node('span', 'autorisations-mosaique');
  for (const carre of mosaique())
    grille.append(style(node('span', ''), { background: carre.couleur, animationDelay: carre.decalage }));
  videoCreation.append(grille, node('span', 'autorisations-balayage'));
  const videoAgent = node('span', 'autorisations-video is-agent');
  const arbre = node('span', 'autorisations-arbre');
  ARBRE.forEach(([retrait, largeur, couleur], rang) => {
    const ligne = style(node('span', ''), { marginLeft: retrait + 'px', animationDelay: (rang * 0.5).toFixed(2) + 's' });
    ligne.append(style(node('span', ''), { background: couleur }), style(node('span', ''), { width: largeur + 'px' }));
    arbre.append(ligne);
  });
  const code = node('span', 'autorisations-code');
  LIGNES.forEach(([retrait, morceaux], rang) => {
    const ligne = style(node('span', ''), { marginLeft: retrait + 'px', animationDelay: (rang * 0.42).toFixed(2) + 's' });
    for (const [largeur, couleur] of morceaux) ligne.append(style(node('span', ''), { width: largeur + 'px', background: couleur }));
    code.append(ligne);
  });
  const construit = node('span', 'autorisations-construit');
  construit.append(node('span', ''), node('span', ''));
  videoAgent.append(arbre, code, construit, node('span', 'autorisations-balayage'));
  const cartes = { creation: carte('creation', 'Création', videoCreation), agent: carte('agent', 'Agent', videoAgent) };
  onglets.append(cartes.creation, cartes.agent);
  racine.replaceChildren(onglets, panneau);

  /** Un menu de verre sous `ancre` (la pastille), au moins aussi large qu'elle ; flèches, Entrée, Échap. */
  function ouvrirMenu({ ancre, bouton, label, options, role = 'listbox' }) {
    fermerMenu();
    const liste = node('div', 'glass-menu autorisations-menu');
    liste.setAttribute('role', role);
    liste.setAttribute('aria-label', label);
    const items = options.map(option => {
      const item = node('button', 'autorisations-option' + (option.classe ? ' ' + option.classe : ''));
      item.type = 'button';
      item.setAttribute('role', role === 'listbox' ? 'option' : 'menuitem');
      if (role === 'listbox') item.setAttribute('aria-selected', String(Boolean(option.choisie)));
      if (option.picto) item.append(dessin('autorisations-option-picto', pictogramme(option.picto, 1.1)));
      const mots = node('span', 'autorisations-option-mots');
      mots.append(node('span', 'autorisations-option-nom', option.nom));
      if (option.aide) mots.append(node('span', 'autorisations-option-aide', option.aide));
      item.append(mots);
      if (option.off) {
        item.setAttribute('aria-disabled', 'true');
        item.dataset.tip = option.off;
      }
      item.onclick = () => {
        if (option.off) return;
        fermerMenu();
        option.choisir();
      };
      return item;
    });
    liste.append(...items);
    liste.onkeydown = event => {
      const at = items.indexOf(page.activeElement),
        pas = { ArrowDown: 1, ArrowUp: items.length - 1 }[event.key];
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault?.();
        event.stopPropagation?.();
        fermerMenu();
      } else if (pas) {
        event.preventDefault?.();
        event.stopPropagation?.();
        items[(Math.max(at, 0) + pas) % items.length]?.focus?.();
      }
    };
    (ancre.closest?.('dialog') ?? page.body).append(liste);
    if (liste.style) liste.style.minWidth = (ancre.offsetWidth || 0) + 'px';
    openPopup(liste, ancre, { align: 'start', gap: 4 });
    bouton.setAttribute('aria-expanded', 'true');
    bouton.classList?.add?.('is-ouvert');
    const dehors = event => {
      if (!liste.contains?.(event.target) && !bouton.contains?.(event.target)) fermerMenu(false);
    };
    page.addEventListener?.('pointerdown', dehors, true);
    menu = { liste, bouton, dehors };
    (items.find(item => item.getAttribute('aria-selected') === 'true') ?? items.find(item => !item.dataset.tip) ?? items[0])?.focus?.();
  }
  function fermerMenu(rendre = true) {
    if (!menu) return;
    const { liste, bouton, dehors } = menu;
    menu = null;
    page.removeEventListener?.('pointerdown', dehors, true);
    closePopup(liste);
    liste.remove?.();
    bouton.setAttribute('aria-expanded', 'false');
    bouton.classList?.remove?.('is-ouvert');
    if (rendre) bouton.focus?.({ preventScroll: true });
  }

  /** L'option cachée de Léo : « Désactiver » une capacité, ou « Activer » ; la dernière active ne se désactive pas. */
  function menuCache(capacite, carteVisee) {
    const { vue } = donnees();
    const actives = { creation: vue?.creation !== false, agent: vue?.agent === true },
      active = actives[capacite],
      autre = capacite === 'agent' ? 'creation' : 'agent';
    ouvrirMenu({
      ancre: carteVisee,
      bouton: carteVisee,
      label: capacite === 'agent' ? 'Agent' : 'Création',
      role: 'menu',
      options: [
        {
          nom: active ? 'Désactiver' : 'Activer',
          off: active && !actives[autre] ? 'Gardez au moins une capacité active.' : '',
          choisir: () => basculer(capacite, !active),
        },
      ],
    });
  }

  /** Une pastille : le nom (et l'adresse d'un serveur), puis son menu, ou « Toujours demander » fixe. */
  function pastille({ nom, adresse = '', fixe = false, niveau = '', niveaux = [], choisir }) {
    const element = node('div', 'autorisations-pastille');
    const nomme = node('span', 'autorisations-nom');
    const texte = node('span', 'autorisations-nom-texte', nom);
    nomme.append(texte);
    if (adresse) nomme.append(node('span', 'autorisations-adresse', adresse));
    wholeWhenCut(nomme, texte);
    element.append(nomme);
    if (fixe) {
      const fixee = node('span', 'autorisations-fixe');
      fixee.append(dessin('autorisations-cadenas', CADENAS), node('span', '', 'Toujours demander'));
      element.append(fixee);
      return element;
    }
    const choisi = niveaux.find(n => n.id === niveau) ?? niveaux[0];
    const bouton = node('button', 'autorisations-choix' + (choisi.id === 'tout-autoriser' ? ' is-tout' : ''));
    bouton.type = 'button';
    bouton.setAttribute('aria-haspopup', 'listbox');
    bouton.setAttribute('aria-expanded', 'false');
    bouton.setAttribute('aria-label', `${nom} : ${choisi.nom}`);
    bouton.append(
      dessin('autorisations-picto', pictogramme(choisi.picto)),
      node('span', 'autorisations-choix-nom', choisi.nom),
      dessin('autorisations-chevron', CHEVRON),
    );
    bouton.onclick = () => {
      if (menu?.bouton === bouton) return fermerMenu();
      ouvrirMenu({
        ancre: element,
        bouton,
        label: nom,
        options: niveaux.map(n => ({
          ...n,
          classe: (n.id === 'tout-autoriser' ? 'is-tout' : '') + (n.id === choisi.id ? ' is-choisie' : ''),
          choisie: n.id === choisi.id,
          choisir: () => n.id !== choisi.id && choisir(n.id),
        })),
      });
    };
    element.append(bouton);
    return element;
  }

  /** Le bloc redessiné d'après ce que la page sait maintenant (un compte connecté, un niveau changé…). */
  function peindre() {
    const { vue, remote, cloud, creationLocale } = donnees();
    const actives = { creation: vue?.creation !== false, agent: vue?.agent === true };
    for (const [capacite, element] of Object.entries(cartes)) {
      const choisie = mode === capacite;
      element.setAttribute('aria-selected', String(choisie));
      element.tabIndex = 0;
      element.classList?.toggle?.('is-choisie', choisie);
      element.classList?.toggle?.('is-eteinte', !actives[capacite]);
    }
    racine.dataset.mode = mode;
    panneau.setAttribute('aria-labelledby', cartes[mode].id);
    const pastilles =
      mode === 'agent'
        ? fournisseursAgent({ remote, cloud }).map(fournisseur =>
            pastille({
              nom: fournisseur.nom,
              adresse: fournisseur.adresse,
              niveau: niveauAgent(fournisseur, vue?.niveaux),
              niveaux: NIVEAUX_AGENT,
              choisir: niveau => reglerAgent(fournisseur.cle, niveau),
            }),
          )
        : fournisseursCreation({ remote, cloud }).map(fournisseur =>
            pastille({
              nom: fournisseur.nom,
              fixe: fournisseur.fixe,
              niveau: creationLocale,
              niveaux: NIVEAUX_CREATION,
              choisir: niveau => reglerCreation(niveau),
            }),
          );
    // Un menu ouvert reste à sa pastille quand rien ne change : il est refermé sinon.
    fermerMenu(false);
    panneau.replaceChildren(...pastilles);
  }

  return {
    peindre,
    /** L'onglet montré : 'agent' ou 'creation'. */
    mode: () => mode,
    /** Le menu ouvert (les essais). */
    menu: () => menu?.liste ?? null,
    fermer: () => fermerMenu(false),
  };
}
