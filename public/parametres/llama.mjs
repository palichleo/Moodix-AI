/**
 * La version de llama.cpp, sur sa ligne des Paramètres : un seul bouton dit laquelle sert, et son menu en prend une autre.
 * L'expérimentale est la dernière version de nuit : un modèle tout neuf en a besoin avant la stable suivante. `nouvelles` : ce
 * que rend GET /api/llama/news, avec `installed` tel que la page le connaît.
 */
import { ouvrirMenu } from '../composants/menu.mjs';

const MOTS = { stable: 'Stable', experimental: 'Expérimentale', mien: 'Le mien' };

/** « b13010 » avant « b12977 » : le numéro d'une version de llama.cpp, ou 0. */
export const numeroDe = tag => Number(/^b(\d+)$/.exec(String(tag || ''))?.[1] || 0);

/** Celle qui sert : 'stable', 'experimental' ou 'mien', celui de l'utilisateur ; '' quand rien ne permet de le dire. */
export function sorteDe(nouvelles) {
  if (nouvelles?.engine && !nouvelles.ours) return 'mien';
  if (!nouvelles?.stable) return '';
  return numeroDe(nouvelles.installed) > numeroDe(nouvelles.stable.tag) ? 'experimental' : 'stable';
}

/** Rien de plus récent à prendre, dans la sorte de celle qui sert. */
export function aJour(nouvelles) {
  const { installed, stable, experimental, missing } = nouvelles ?? {},
    derniere = sorteDe(nouvelles) === 'experimental' ? (experimental ?? stable) : stable;
  return Boolean(derniere) && !missing && numeroDe(installed) >= numeroDe(derniere.tag);
}

/**
 * Les lignes du menu. `prendre(tag)` installe cette version ('' : la stable) ; `place(octets)` écrit ce qu'elle télécharge ;
 * `mien` : `choisir`, et `tenu`, pourquoi on ne peut pas.
 */
export function lignesDe(nouvelles, { prendre, place, mien }) {
  const sorte = sorteDe(nouvelles),
    offre = (nom, aucune) => {
      const une = nouvelles?.[nom];
      return {
        mot: MOTS[nom],
        note: une ? une.tag + (une.here ? '' : ' · ' + place(une.size)) : '',
        choisi: sorte === nom,
        eteint: une ? '' : nouvelles && !nouvelles.error ? aucune : 'Versions officielles indisponibles pour l’instant.',
        // (Le sien peut porter le même numéro : ce n'est pas celui-ci pour autant.)
        action: () => (sorte === 'mien' || une.tag !== nouvelles.installed) && prendre(nom === 'stable' ? '' : une.tag),
      };
    };
  return [
    offre('stable', 'Aucune version officielle pour cet ordinateur.'),
    offre('experimental', 'Aucune version plus récente que la stable.'),
    null,
    { mot: 'Choisir le mien…', choisi: sorte === 'mien', eteint: mien.tenu, action: mien.choisir },
  ];
}

/** Le bouton du menu, et son `mot`, la version qui sert (`dire`). `gestes` : ceux de `lignesDe`, au moment du clic. */
export function choixDeLlama({ bouton, mot, lire, tenu, gestes }) {
  bouton.onclick = () => {
    if (!tenu(bouton)) ouvrirMenu(bouton, lignesDe(lire(), gestes()), { nom: 'Version de llama.cpp' });
  };
  return {
    dire() {
      mot.textContent = MOTS[sorteDe(lire())] || 'Version';
      bouton.setAttribute('aria-label', 'Version de llama.cpp : ' + mot.textContent);
    },
  };
}
