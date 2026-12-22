/**
 * Un film fini : il se lit là, comme une vidéo ; dessous, la bande de ses plans, puis ses gestes. Hors de l'écran, il s'arrête
 * et rend tout ce qu'il a lu.
 */
import { eteindre, noeud } from '../../composants/noeud.mjs';
import { wholeWhenCut } from '../../help-tips.mjs';
import { clipPlayer } from '../../take-player.mjs';
import { cadreDeCreation } from '../creations/cadre.mjs';
import { boutonDeGeste } from '../creations/gestes.mjs';
import { suivreLaVue } from '../creations/vue.mjs';
import { filmALire } from './a-lire.mjs';
import { bandeDesPlans } from './bande.mjs';
import { FilmALire } from './lecteur.mjs';
import { plansDits } from './mots.mjs';

/** Le lecteur se dessine encore avec les éléments de l'ancienne page. */
const element = (balise, classe = '', texte = '') => noeud(balise, { classe: classe || null, texte: texte || null });
/** Sa forme, d'après ses réglages : sa taille (« 1344 × 768 »), sinon son format (« 16:9 »). */
function formeDe({ choix = [] }) {
  const mot = cle => choix.find(un => un.cle === cle)?.mot ?? '',
    [largeur, hauteur] = mot('taille').split('×').map(Number);
  return { media: 'film', largeur, hauteur, format: mot('format') };
}

/**
 * `ouvrir(prise)` : en grand ; `vignette(prise)` : l'adresse de son image ; `exporter()` : rend la main une fois fini ;
 * `versStudio()` ; `rater(phrase)`.
 */
export function filmFini({ api, ouvrir, vignette, exporter, versStudio, rater }) {
  const cadre = cadreDeCreation({ media: 'film' }),
    bande = bandeDesPlans({ ouvrir, vignette });
  let vue = null,
    dite = '',
    lecteur = null;
  const film = new FilmALire({ lire: () => filmALire(api, vue), secondes: 0 }),
    sortir = boutonDeGeste({ mot: 'Exporter le film', icone: 'tele' }, async () => {
      eteindre(sortir, 'Ce film s’exporte déjà.');
      await exporter();
      eteindre(sortir);
    });
  cadre.etat('faite');
  cadre.ouvrir.append(film.ecran);
  // Un clic sur l'image le lit, un autre le met en pause ; au clavier, c'est ▶.
  Object.assign(cadre.ouvrir, { disabled: false, tabIndex: -1, onclick: () => lecteur.toggle() });
  cadre.ouvrir.setAttribute('aria-hidden', 'true');
  cadre.gestes.before(bande.element);
  cadre.gestes.hidden = false;
  cadre.gestes.append(noeud('div', { classe: 'creation-actes' }, sortir), boutonDeGeste({ mot: 'Ouvrir dans le Studio', icone: 'studio' }, versStudio, 'studio'));
  for (const quand of ['timeupdate', 'pause', 'ended', 'emptied']) film.addEventListener(quand, () => bande.cerner(film.plan));
  film.addEventListener('error', () => rater('Ce film ne peut pas être lu pour l’instant.'));
  suivreLaVue(cadre.cadre, vu => vu || film.rendre());

  return {
    element: cadre.element,
    /** La vue du serveur ; le même film ne bouge pas, un film changé s'arrête et se relira. */
    mettre(neuve) {
      const { revision, name, plans, secondes } = neuve,
        mots = JSON.stringify([revision, name, plans]);
      vue = neuve;
      if (mots === dite) return;
      dite = mots;
      cadre.former(formeDe(neuve));
      cadre.nommer({ nom: name, modele: plansDits(plans.length), dessin: 'film' });
      // Coupé, son nom est entier dans sa bulle.
      const etiquette = cadre.cadre.querySelector('.creation-nom');
      wholeWhenCut(etiquette, etiquette.children[1]);
      cadre.element.setAttribute('aria-label', `Film : ${name}`);
      bande.mettre(plans);
      film.rendre(secondes);
      if (!lecteur) {
        lecteur = clipPlayer({ node: element, video: film, label: `Lecteur · ${name}`, what: 'le film', neuf: true });
        cadre.cadre.append(lecteur.element);
      }
      void vignette(plans[0].prise).then(adresse => {
        if (mots !== dite) return;
        cadre.image.hidden = !adresse;
        if (adresse && cadre.image.getAttribute('src') !== adresse) cadre.image.src = adresse;
      });
    },
  };
}
