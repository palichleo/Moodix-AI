/**
 * Les maquettes d'une réponse, dans le fil : un bloc par fichier, à la place où Axolithe l'a montré la dernière fois, avec
 * l'image fixe de sa dernière version. Jamais de maquette vivante ici : un clic l'ouvre dans la vue des prises.
 *
 * Le cadre est celui d'une image créée (creations/cadre.mjs) : le même métal pendant qu'elle se prépare, la même largeur, les
 * mêmes coins, la même façon de dire pourquoi il n'y a rien à voir. Son nom est dessous : l'image d'une page se voit entière.
 */
import { bouton } from '../../composants/bouton.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { avancee } from '../../vivant/avancee.mjs';
import { ajouter, placeVide } from '../creations/cadres.mjs';
import { poserLEchec } from '../creations/echec.mjs';
import { SANS_IMAGE, erreurDite, ligneDite, nomDit } from './mots.mjs';
import { imageDe } from './versions.mjs';

/** Prête avant ce délai (ms), elle ne dit pas qu'elle se prépare : un fichier absent ne fait pas clignoter un cadre. */
const ATTENTE = 150,
  /** L'écran d'une maquette dont on ne sait encore rien : celui de l'outil. */
  ECRAN = { largeur: 1280, hauteur: 800 };

const entier = valeur => Number.isInteger(valeur) && valeur > 0;
/** Ce que l'étape garde de sa maquette, si elle a une version à montrer. */
const versionDe = ({ apercu } = {}) => (apercu && ['numero', 'version', 'largeur', 'hauteur'].every(nom => entier(apercu[nom])) ? apercu : null);
const ENTIER = /^(?:[a-z]:\/|\/)/i;
const droit = chemin => String(chemin ?? '').replaceAll('\\', '/').replace(/^(?:\.\/)+/, '').toLowerCase();
/** Le même fichier, tel que le modèle l'a écrit : depuis son dossier de travail, ou par son chemin entier. */
export function memeFichier(a, b) {
  const [un, autre] = [droit(a), droit(b)];
  if (un === autre) return true;
  if (ENTIER.test(un) === ENTIER.test(autre)) return false;
  return un.endsWith(`/${autre}`) || autre.endsWith(`/${un}`);
}

/** Le bloc d'un fichier. */
function blocDuFichier({ conversation, versions, ouvrir }) {
  const place = placeVide(),
    cadre = ajouter(place, { media: 'image', ...ECRAN });
  let metal = null,
    dite = '';
  place.classList.add('maquettes');
  // Le signe qu'elle s'agrandit : au survol et au clavier seulement.
  cadre.cadre.append(noeud('span', { classe: 'maquette-plein' }, icone('plein', 'petite')));
  const nom = noeud('p', { classe: 'maquette-nom' });
  place.append(nom);
  // Coupé, le nom du fichier est entier dans sa bulle.
  nom.addEventListener('pointerover', () => {
    const fichier = nom.querySelector('.maquette-fichier');
    if (fichier?.scrollWidth > fichier?.clientWidth + 1) nom.dataset.tip = fichier.textContent;
    else delete nom.dataset.tip;
  });
  cadre.dire('');

  /** Une phrase à la place de l'image ; le cadre entier s'ouvre au clic. */
  function sansImage(phrase) {
    cadre.image.hidden = true;
    cadre.cadre.append(
      noeud('div', { classe: 'maquette-dite' }, noeud('p', { texte: phrase }), bouton({ mot: 'Ouvrir', action: () => cadre.ouvrir.click() })),
    );
  }
  const vider = () => cadre.cadre.querySelectorAll('.creation-echec, .maquette-dite').forEach(element => element.remove());

  async function montrer(vue, cle) {
    const { numero, largeur, hauteur } = vue,
      ecran = { largeur, hauteur },
      arretee = vue.etat === 'arretee',
      verifiee = Number.isInteger(vue.defauts);
    // Lue ici, son adresse est déjà là : une conversation redessinée ne clignote pas.
    let adresse = arretee ? '' : imageDe(versions.une(conversation, numero), ecran);
    if (verifiee && !adresse) {
      try {
        adresse = imageDe(await versions.avec(conversation, numero, ecran), ecran);
      } catch {
        // Le serveur n'a pas répondu : la maquette est là quand même, et s'ouvre.
      }
      if (dite !== cle) return;
    }
    vider();
    cadre.etat('faite');
    cadre.former({ media: 'image', ...ecran });
    nom.replaceChildren(...ligneDite(vue.nom, vue.version));
    cadre.ouvrir.disabled = arretee;
    cadre.ouvrir.setAttribute('aria-label', `Ouvrir la maquette ${nomDit(vue.nom, vue.version)}`);
    cadre.ouvrir.onclick = () => ouvrir(numero);
    if (arretee) poserLEchec(cadre, vue.erreur ?? '', [{ mot: 'Rouvrir', action: () => ouvrir(numero, { rouvrir: true }) }], 'arrete');
    else if (!adresse) {
      sansImage((!verifiee && vue.erreur) || SANS_IMAGE);
      attendreLImage(vue, cle);
    }
    else {
      cadre.image.alt = '';
      cadre.image.onerror = () => dite === cle && !cadre.image.hidden && sansImage(SANS_IMAGE);
      if (cadre.image.getAttribute('src') !== adresse) cadre.image.src = adresse;
      cadre.image.hidden = false;
    }
    cadre.element.setAttribute('aria-label', ['Maquette', nomDit(vue.nom, vue.version), arretee && vue.erreur].filter(Boolean).join(' · '));
    const fini = metal;
    metal = null;
    if (arretee) fini?.arreter();
    else await fini?.finir(adresse);
  }

  /** Elle peut encore se faire : la fenêtre était réduite, ou on ouvre la maquette. */
  function attendreLImage(vue, cle) {
    const oter = versions.ecouter(changee => {
      const ici = dite === cle && place.isConnected;
      if (ici && (changee !== conversation || !imageDe(versions.une(conversation, vue.numero), vue))) return;
      oter();
      if (ici) void montrer(vue, cle);
    });
  }

  function preparer(chemin) {
    const fichier = String(chemin).split(/[\\/]/).at(-1);
    if (!nom.children.length) nom.replaceChildren(...ligneDite(fichier));
    vider();
    cadre.etat('encours');
    cadre.ouvrir.disabled = true;
    cadre.element.setAttribute('aria-label', `Maquette en préparation · ${fichier}`);
    metal ??= avancee(cadre.cadre, { mot: 'En préparation' });
  }

  return {
    element: place,
    /** `vue` : ce que l'étape garde de sa version ; à sa place, `chemin` : une nouvelle se prépare. Rend vrai si elle a changé. */
    dire(vue, chemin = '') {
      // (L'agent n'a pas encore écrit le nom du fichier.)
      if (!chemin && !vue) return false;
      const cle = JSON.stringify(chemin || vue);
      if (cle === dite) return false;
      dite = cle;
      if (chemin) preparer(chemin);
      else void montrer(vue, cle);
      return true;
    },
  };
}

/**
 * `versions` (versions.mjs) ; `ouvrir(numero, options)` : dans la vue des prises ; `poser(element)` : au bout de la réponse, là où
 * elle en est ; `quandBouge()` : le fil a grandi.
 */
export function maquettesDeReponse({ conversation, versions, ouvrir, poser, quandBouge = () => {}, plusTard = globalThis.setTimeout }) {
  /** Un par fichier : `{ chemin, bloc, ligne, appel }` ; `appel` : celui qui l'a mis là où il est. */
  const fichiers = [],
    /** Les appels qui se préparent depuis assez longtemps pour le dire. */
    longs = new Set(),
    attendus = new Set();
  let derniere = null;

  const duFichier = chemin => {
    let sien = fichiers.find(fichier => memeFichier(fichier.chemin, chemin));
    if (!sien) fichiers.push((sien = { chemin, bloc: null, ligne: null, appel: '' }));
    return sien;
  };
  /** Se prépare-t-elle depuis assez longtemps pour le dire ? Sinon, on y revient. */
  function longue({ appel }) {
    if (!attendus.has(appel)) {
      attendus.add(appel);
      plusTard(() => (longs.add(appel), dessiner()), ATTENTE);
    }
    return longs.has(appel);
  }
  const oter = (sien, quoi) => {
    sien[quoi]?.element.remove();
    sien[quoi] = null;
  };
  /** Mis (ou remis) au bout de la réponse quand c'est un nouvel appel qui le montre. */
  function mettre(sien, element, appel) {
    if (element.parentNode && sien.appel === appel) return false;
    sien.appel = appel;
    poser(element);
    return true;
  }
  /** Ce que la vue des prises saura d'elle (versions.mjs). */
  const retenir = ({ appel, contenu }, { numero, largeur, hauteur, etat, erreur, defauts }) =>
    versions.noter(conversation, numero, {
      ecran: { largeur, hauteur },
      etat,
      erreur,
      defauts,
      appel,
      ...(typeof contenu?.resultat === 'string' ? { resultat: contenu.resultat } : {}),
    });

  function dessiner() {
    const { etapes, vivante } = derniere,
      siennes = new Map(),
      derniereMontree = etapes.findLastIndex(versionDe);
    for (const etape of etapes) {
      const sien = duFichier(etape.resume),
        vue = versionDe(etape);
      siennes.set(sien, [...(siennes.get(sien) ?? []), etape]);
      if (vue) retenir(etape, vue);
    }
    let bouge = false;
    for (const sien of fichiers) {
      const fin = siennes.get(sien)?.at(-1),
        gardee = siennes.get(sien)?.findLast(versionDe),
        prepare = Boolean(fin?.vivante) && longue(fin);
      if (prepare || gardee) {
        oter(sien, 'ligne');
        sien.bloc ??= blocDuFichier({ conversation, versions, ouvrir });
        const mis = mettre(sien, sien.bloc.element, (prepare ? fin : gardee).appel),
          dit = sien.bloc.dire(gardee?.apercu, prepare ? fin.resume : '');
        bouge ||= mis || dit;
        continue;
      }
      oter(sien, 'bloc');
      // (Une demande arrêtée se dit déjà.)
      if (!fin?.issue || fin.issue === 'arrete') {
        oter(sien, 'ligne');
        continue;
      }
      sien.ligne ??= { element: noeud('p', { classe: 'message-note' }) };
      sien.ligne.element.textContent = erreurDite(fin.apercu, fin.issue);
      mettre(sien, sien.ligne.element, fin.appel);
      // À sa place dès maintenant, vue à la fin seulement : ce qu'Axolithe corrige ensuite ne reste que dans sa trace.
      sien.ligne.element.hidden = vivante || etapes.indexOf(fin) < derniereMontree;
    }
    if (bouge && vivante) quandBouge();
  }

  return {
    /** Les étapes « Montre » de la réponse, celle qui se fait en dernier ; `vivante` : la réponse se fait encore. */
    dire(etapes, vivante) {
      if (!etapes.length && !fichiers.length) return;
      derniere = { etapes, vivante };
      dessiner();
    },
    /** Une conversation relue : ce que cet appel a montré va ici, au bout de ce qui est déjà dessiné. */
    placer(appel) {
      for (const { bloc, ligne, appel: sien } of fichiers) if (sien === appel && (bloc ?? ligne)) poser((bloc ?? ligne).element);
    },
  };
}
