/**
 * Les Autorisations (Paramètres › Moodix AI) : ce que Moodix AI fait sans vous demander, fournisseur par fournisseur.
 * Deux cartes-onglets (Création, une nuit en carrés ; Agent, des lignes de code), puis une pastille par fournisseur
 * connecté, chacune avec son menu. Le sens des choix n'est écrit que dans le menu ouvert. (Maquette « toute
 * l'interface », page Moodix AI.)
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

/** Les trois niveaux de l'agent, leur signe (composants/signe.css : vide, à moitié, plein) et leur ligne grise. */
export const NIVEAUX_AGENT = Object.freeze([
  { id: 'toujours-demander', nom: 'Toujours demander', aide: 'Il demande, sauf pour lire le projet', signe: 'a-venir' },
  { id: 'workspace', nom: 'Dans le Workspace', aide: 'Libre dans le projet, sauf les commandes', signe: 'arrete' },
  { id: 'tout-autoriser', nom: 'Tout autoriser', aide: 'Il ne demande plus rien', signe: 'non-vu' },
]);
/** Les deux niveaux de la Création locale. */
export const NIVEAUX_CREATION = Object.freeze([
  { id: 'toujours-demander', nom: 'Demander', aide: 'Il propose, vous lancez', signe: 'a-venir' },
  { id: 'tout-autoriser', nom: 'Tout autoriser', aide: 'Il lance ses créations sans attendre', signe: 'non-vu' },
]);
/** Pourquoi un compte qui crée n'a pas de menu. */
export const TOUJOURS = 'Une création cloud vous demande toujours, avec son prix.';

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

const icone = (nom, taille = '') => `<svg class="icone${taille && ' ' + taille}" aria-hidden="true"><use href="#k-${nom}"></use></svg>`;
const ICONES = { creation: 'cree', agent: 'lance' };
/** Les sept lignes de code de la carte Agent : leur retrait et la largeur de leurs morceaux, en points. */
const LIGNES = [
  [0, [40, 96, 30]],
  [18, [60, 44]],
  [18, [28, 120, 54]],
  [36, [80, 36, 62]],
  [36, [46, 104]],
  [18, [70]],
  [0, [22]],
];
const COULEURS = ['#8f86ff', '#eee8de', '#5fb7b0', '#b06ad0', 'rgba(238, 232, 222, 0.34)'];

// ------------------------------------------------------------------ le bloc

/**
 * Le bloc, dans `racine` (vide). `donnees()` : `{ vue, remote, cloud, creationLocale }` (la vue de GET /api/agent, les
 * connexions de Moodix AI, les comptes de Cloud, le niveau de la Création locale). `reglerAgent(cle, niveau)`,
 * `reglerCreation(niveau)`, `basculer(capacite, active)` : ce qu'un choix demande au serveur. `vivant` : `{ vif, avancer }`
 * (vivant/vif.mjs), qui dessine la nuit de la Création.
 */
export function setupAutorisations({ racine, node, donnees, reglerAgent, reglerCreation, basculer, vivant = null }) {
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

  /** Le signe d'un niveau : son nom, à côté, le dit déjà. */
  const signe = nom => {
    const element = node('span', 'signe ' + nom);
    element.setAttribute('aria-hidden', 'true');
    return element;
  };

  // Les deux cartes : l'image (132 px), puis le nom. Seule celle de la carte choisie bouge.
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
    titre.append(dessin('autorisations-carte-icone', icone(ICONES[capacite])), node('span', '', nom));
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
  const nuit = vivant?.vif?.('lune', { p: 0 }) ?? node('canvas', '');
  nuit.classList?.add?.('autorisations-video');
  const code = node('span', 'autorisations-video autorisations-code');
  LIGNES.forEach(([retrait, morceaux], rang) => {
    const ligne = style(node('span', ''), { paddingLeft: retrait + 'px' });
    morceaux.forEach((largeur, at) =>
      ligne.append(
        style(node('i', ''), {
          width: largeur + 'px',
          background: COULEURS[(rang * 2 + at) % COULEURS.length],
          animationDelay: (rang * 0.45 + at * 0.16).toFixed(2) + 's',
        }),
      ),
    );
    code.append(ligne);
  });
  const cartes = { creation: carte('creation', 'Création', nuit), agent: carte('agent', 'Agent', code) };
  onglets.append(cartes.creation, cartes.agent);
  racine.replaceChildren(onglets, panneau);

  /** Un menu contre `ancre` (la pastille), au moins aussi large qu'elle ; flèches, Entrée, Échap. */
  function ouvrirMenu({ ancre, bouton, label, options }) {
    fermerMenu();
    const liste = node('div', 'neuf panneau menu-lignes autorisations-menu');
    liste.setAttribute('role', 'menu');
    liste.setAttribute('aria-label', label);
    const items = options.map(option => {
      const item = node('button', 'autorisations-option' + (option.classe ? ' ' + option.classe : ''));
      item.type = 'button';
      item.setAttribute('role', option.choisie === undefined ? 'menuitem' : 'menuitemradio');
      if (option.choisie !== undefined) item.setAttribute('aria-checked', String(option.choisie));
      if (option.signe) item.append(signe(option.signe));
      const mots = node('span', 'menu-mot', option.nom);
      if (option.aide) mots.append(node('span', 'menu-dit', option.aide));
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
    openPopup(liste, ancre, { align: 'start' });
    bouton.setAttribute('aria-expanded', 'true');
    ancre.classList?.add?.('is-ouvert');
    const dehors = event => {
      if (!liste.contains?.(event.target) && !ancre.contains?.(event.target)) fermerMenu(false);
    };
    page.addEventListener?.('pointerdown', dehors, true);
    menu = { liste, bouton, ancre, dehors };
    (items.find(item => item.getAttribute('aria-checked') === 'true') ?? items.find(item => !item.dataset.tip) ?? items[0])?.focus?.();
  }
  function fermerMenu(rendre = true) {
    if (!menu) return;
    const { liste, bouton, ancre, dehors } = menu;
    menu = null;
    page.removeEventListener?.('pointerdown', dehors, true);
    closePopup(liste);
    liste.remove?.();
    bouton.setAttribute('aria-expanded', 'false');
    ancre.classList?.remove?.('is-ouvert');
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
      fixee.append(signe('a-venir'), node('span', '', 'Toujours demander'));
      element.classList?.add?.('is-fixe');
      element.dataset.tip = TOUJOURS;
      element.append(fixee);
      return element;
    }
    const choisi = niveaux.find(n => n.id === niveau) ?? niveaux[0];
    const bouton = node('button', 'autorisations-choix');
    bouton.type = 'button';
    bouton.setAttribute('aria-haspopup', 'menu');
    bouton.setAttribute('aria-expanded', 'false');
    bouton.setAttribute('aria-label', `${nom} : ${choisi.nom}`);
    bouton.append(signe(choisi.signe), node('span', '', choisi.nom), dessin('autorisations-chevron', icone('chev', 'petite')));
    bouton.onclick = () => {
      if (menu?.bouton === bouton) return fermerMenu();
      ouvrirMenu({
        ancre: element,
        bouton,
        label: nom,
        options: niveaux.map(n => ({
          ...n,
          choisie: n.id === choisi.id,
          choisir: () => n.id !== choisi.id && choisir(n.id),
        })),
      });
    };
    // Toute la pastille se clique.
    nomme.onclick = () => bouton.onclick();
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
    vivant?.avancer?.(nuit, mode === 'creation' ? 1 : 0);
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
