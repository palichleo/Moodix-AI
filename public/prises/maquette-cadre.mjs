/**
 * La maquette vivante dans la carte du milieu : une seule à la fois, sous son image fixe le temps de s'ouvrir, réduite pour
 * tenir (`part`), à sa vraie taille quand elle y tient. Arrêtée, elle dit pourquoi à sa place, avec « Rouvrir ».
 */
import { ARRETS } from '../chat/apercu/mots.mjs';
import { ouvrirUneMaquette } from '../chat/apercu/cadre.mjs';
import { bouton } from '../composants/bouton.mjs';
import { noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';

/**
 * `frame` : le cadre de la prise ; `quandChange()` : ouverte ou arrêtée ; `surEchap()` : Échap, tapé dans la maquette ;
 * `surLien(vers)` : un lien vers une autre de ses pages y a été cliqué ; `ouvrir` : cadre.mjs.
 */
export function cadreDeLaMaquette({ frame, quandChange = () => {}, surEchap = () => {}, surLien = () => {}, ouvrir = ouvrirUneMaquette }) {
  let ici = null;
  /** Axolithe revient à l'écran : celle qui l'attendait s'ouvre. */
  function revenue() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', revenue);
    ici?.attend?.();
  }

  function retirer() {
    document.removeEventListener('visibilitychange', revenue);
    if (ici) ici.attend = null;
    ici?.cadre?.fermer();
    ici?.hote?.remove();
    ici?.arret?.remove();
  }
  function dire(raison, { rouvrir = true } = {}) {
    ici.cadre = null;
    ici.hote.remove();
    ici.arretee = true;
    ici.arret = noeud(
      'div',
      { classe: 'maquette-arret neuf', role: 'status' },
      signe('arrete'),
      noeud('p', { texte: raison }),
      rouvrir && bouton({ mot: 'Rouvrir', action: () => partir({ rouvrir: true }) }),
    );
    frame.append(ici.arret);
    quandChange();
  }
  function partir({ rouvrir = false } = {}) {
    retirer();
    const { maquette, nom, ecran, page, place } = ici,
      hote = noeud('div', { classe: 'maquette-hote', role: 'group', 'aria-label': `Maquette ${maquette.nom}` }),
      sienne = ici;
    Object.assign(ici, { hote, arret: null, arretee: false });
    frame.append(hote);
    placer(ecran, ici.part);
    if (!rouvrir && maquette.etat === 'arretee') return dire(maquette.erreur || ARRETS.boucle);
    // Fenêtre réduite ou cachée : un cadre y a un écran de 0 sur 0. Son image reste, elle s'ouvre au retour.
    if (document.hidden) {
      ici.attend = () => partir({ rouvrir });
      document.addEventListener('visibilitychange', revenue);
      return;
    }
    ici.cadre = ouvrir({
      hote,
      adresse: maquette.adresse + (page ? `&page=${page.split('#').map(encodeURIComponent).join('#')}` : ''),
      place,
      nom,
      ...ecran,
      // (Sans `title` : sa bulle passerait sur la maquette. Son nom est celui de l'hôte.)
      titre: '',
      rouvrir,
      surPret: () => hote.classList.add('prete'),
      // Tout ce qu'elle peut demander, et seulement quand le clavier est chez elle : elle peut avoir écrit ce message elle-même.
      surMessage: ({ quoi, vers }) => {
        if (ici !== sienne || document.activeElement !== ici.cadre?.element) return;
        if (quoi === 'echap') surEchap();
        else if (quoi === 'page' && typeof vers === 'string') surLien(vers.slice(0, 1000));
      },
      surArret: raison => ici === sienne && dire(ARRETS[raison] ?? ARRETS.boucle, { rouvrir: raison !== 'figees' }),
    });
    if (!ici.cadre) return dire(maquette.erreur || ARRETS.boucle);
    quandChange();
  }
  /** Son écran, et ce qu'il en reste dans la carte. La maquette reste ouverte : ce qui y est cliqué ou écrit aussi. */
  function placer(ecran, part) {
    Object.assign(ici, { ecran, part });
    const { cadre, hote } = ici;
    Object.assign(hote.style, { width: `${ecran.largeur}px`, height: `${ecran.hauteur}px`, transform: `scale(${part})` });
    if (!cadre) return;
    // (Le cadre la rouvre parfois lui-même, à la taille qu'il a.)
    Object.assign(cadre, ecran);
    if (cadre.element) Object.assign(cadre.element.style, { width: `${ecran.largeur}px`, height: `${ecran.hauteur}px` });
  }
  function fermer() {
    retirer();
    ici = null;
  }
  return {
    /**
     * `maquette` (chat/apercu/maquettes.mjs, `enPrise`) ; `nom` : celui que `cadre.mjs` attend ; `page` : une autre de ses pages,
     * avec son ancre ; `place` : où l'on en était dans la version d'avant.
     */
    montrer(maquette, nom, ecran, part, { page = '', place = '' } = {}) {
      fermer();
      ici = { maquette, nom, ecran, part, page, place };
      partir();
    },
    /** Une autre de ses pages, depuis le haut. */
    aller(page) {
      Object.assign(ici, { page, place: '' });
      partir();
    },
    /** Sa page et sa place, pour la version suivante. */
    ou: () => (ici ? { page: ici.page, place: ici.cadre?.place ?? ici.place } : {}),
    placer: (ecran, part) => ici && placer(ecran, part),
    relancer() {
      if (!ici) return;
      Object.assign(ici, { page: '', place: '' });
      partir({ rouvrir: true });
    },
    arretee: () => Boolean(ici?.arretee),
    fermer,
  };
}
