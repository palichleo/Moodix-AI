/**
 * La version de llama.cpp, sur sa ligne des Paramètres : un seul bouton dit laquelle sert, et son menu en prend une autre.
 * L'expérimentale est la dernière version de nuit : un modèle tout neuf en a besoin avant la stable suivante. `nouvelles` : ce
 * que rend GET /api/llama/news, avec `installed` tel que la page le connaît.
 *
 * Une version stable plus récente (Léo, 05/12 : « ne jamais oublier le bouton ») met « Mettre à jour » sur la ligne et un point à
 * droite de l'onglet Application ; sans llama.cpp du tout, « Installer ». L'expérimentale, elle, n'est que dans le menu :
 * il en sort plusieurs par jour.
 */
import { ouvrirMenu } from '../composants/menu.mjs';

/** Les états d'une installation en cours (GET /api/llama). */
export const EN_COURS = ['checking', 'downloading', 'unpacking', 'trying', 'switching'];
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

const megaoctets = octets => Math.max(1, Math.round((octets || 0) / 1048576)).toLocaleString('fr-FR') + ' Mo';

/**
 * La ligne : la version qui sert, son bouton quand une autre est due, l'installation suivie jusqu'à ce que le modèle tourne
 * dessus. `lire()` : ce que la page sait (`moteur`, sa ligne de GET /api/components ; `panne`, son état en un mot quand il ne
 * va pas ; `marche`, ce que fait son modèle ; `chemin` ; `avis`). `dire` et `mot` écrivent la bulle et l'état d'une ligne de
 * « Versions » ; `marquer` pose le point de l'onglet ; `installee(chemin)` : une version vient d'être mise en service ;
 * `tenu` : un bouton grisé.
 */
export function ligneDeLlama({ $, api, lire, dire, mot, marquer, installee, tenu }) {
  let nouvelles = null,
    suivie = false,
    // Ce qui vient d'être installé : dit sur la ligne jusqu'à la prochaine ouverture des Paramètres.
    faite = '',
    fraiche = false,
    mots = '';
  const note = texte => ($('llama-note').textContent = texte),
    bouton = () => $('llama-go');

  /** Les versions que l'on peut prendre. GitHub est demandé au plus une fois par heure, par le serveur ; son refus ne dit rien ici. */
  async function chercher() {
    try {
      const lues = await (await api('llama/news')).json(),
        { moteur } = lire(),
        // Celle qu'Axolithe a installée, ou celle que dit son `--version` ; une qui ne la dit pas (celle d'Ollama) n'est pas comparée.
        installed = moteur?.version || lues.installed || '',
        missing = moteur ? moteur.state === 'missing' : !lues.engine;
      nouvelles = { ...lues, installed, missing, newer: numeroDe(lues.stable?.tag) > numeroDe(installed) && numeroDe(installed) > 0 };
    } catch {
      nouvelles = null;
    }
    marquer(Boolean(nouvelles && (nouvelles.newer || (nouvelles.missing && nouvelles.stable))));
  }

  /** La bulle : si son modèle tourne, où est son fichier, ce qui est plus récent ; à jour, une coche. */
  function redire() {
    const { moteur, panne, marche, chemin, avis } = lire();
    dire('llama-said', [
      [marche],
      [chemin || 'Aucun moteur choisi', 'mono'],
      // (Un modèle que cette version ne sait pas ouvrir tourne avec une autre : c'est dit.)
      [avis || ''],
      [panne && (moteur.detail || panne), 'warn'],
      [mots],
    ]);
    if (panne) mot('llama-state', panne, 'problem');
    else mot('llama-state', fraiche ? 'À jour' : '', 'fine');
  }

  /** La ligne telle qu'elle est maintenant, ou l'installation en cours suivie. */
  async function montrer() {
    try {
      const travail = await (await api('llama')).json();
      if (EN_COURS.includes(travail.state)) return void suivre();
      const vient = faite;
      faite = '';
      await chercher();
      const stable = nouvelles?.stable,
        due = Boolean(stable) && (nouvelles.newer || nouvelles.missing);
      $('llama-sorte').textContent = MOTS[sorteDe(nouvelles)] || 'Version';
      $('llama-choix').setAttribute('aria-label', 'Version de llama.cpp : ' + $('llama-sorte').textContent);
      note(vient);
      fraiche = aJour(nouvelles);
      bouton().hidden = !due;
      mots = due
        ? nouvelles.newer
          ? `La version ${stable.tag} est disponible.`
          : `Version officielle pour cet ordinateur : ${stable.tag}.`
        : nouvelles?.error
          ? 'Versions officielles indisponibles pour l’instant.'
          : '';
      if (due) proposer('', travail.ours || nouvelles.newer, `${stable.tag} · ${stable.label}${stable.here ? '' : ' (' + megaoctets(stable.size) + ')'}`);
    } catch (erreur) {
      mots = 'Versions officielles de llama.cpp indisponibles : ' + erreur.message;
    } finally {
      redire();
    }
  }

  /** Le bouton de la ligne prend `tag` ('' : la stable) ; `notre` : un llama.cpp d'Axolithe sert déjà. */
  function proposer(tag, notre, bulle = tag) {
    const go = bouton();
    go.textContent = notre ? 'Mettre à jour' : 'Installer';
    if (bulle) go.title = bulle;
    go.onclick = () => void installer(tag);
    go.hidden = false;
  }

  /** Téléchargée, vérifiée, essayée sur la carte, puis mise en service. `tag` : l'expérimentale choisie ; '' : la dernière stable. */
  async function installer(tag = '') {
    bouton().hidden = true;
    try {
      await api('llama/install', tag ? { tag } : {});
    } catch (erreur) {
      note(erreur.message);
      return proposer(tag, nouvelles?.ours);
    }
    await suivre();
  }

  /** L'installation au fil de l'eau, jusqu'à ce que le modèle tourne dessus, ou ce qui l'a arrêtée. */
  async function suivre() {
    if (suivie) return;
    suivie = true;
    // Celle qui s'installe : redemandée après un arrêt, c'est encore celle qui a été choisie.
    let tag = '';
    try {
      while (true) {
        const travail = await (await api('llama')).json();
        tag = travail.tag || '';
        bouton().hidden = true;
        if (travail.state === 'downloading') note(`${travail.step} ${megaoctets(travail.received)} / ${megaoctets(travail.total)}`);
        else if (travail.state === 'error') {
          note(travail.error);
          return proposer(tag, travail.ours);
        } else if (travail.state === 'done') {
          const { result } = travail;
          faite = note(
            `llama.cpp ${result.tag} (${result.label}) installé${travail.used ? ' et utilisé par le modèle' : ''}.` +
              (result.devices[0] ? ' Il voit : ' + result.devices[0] + '.' : ''),
          );
          return await installee(result.enginePath);
        } else if (!EN_COURS.includes(travail.state)) {
          // Axolithe a redémarré pendant l'installation : elle s'est arrêtée là, le bouton la reprend.
          note('');
          return void montrer();
        } else note(travail.step || 'Installation…');
        await new Promise(suite => setTimeout(suite, 800));
      }
    } catch (erreur) {
      note(erreur.message);
      proposer(tag, nouvelles?.ours);
    } finally {
      suivie = false;
    }
  }

  // « Choisir le mien… » : `#engine-locate` le choisit, avec sa raison quand il est grisé.
  $('llama-choix').onclick = () => {
    const [choix, mien] = [$('llama-choix'), $('engine-locate')];
    if (tenu(choix)) return;
    const lignes = lignesDe(nouvelles, {
      prendre: installer,
      place: megaoctets,
      mien: { choisir: () => mien.onclick(), tenu: tenu(mien) ? mien.dataset.tip : '' },
    });
    ouvrirMenu(choix, lignes, { nom: 'Version de llama.cpp' });
  };
  return { chercher, montrer, installer, suivre, redire, suivie: () => suivie };
}
