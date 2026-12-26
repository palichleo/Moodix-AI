/** « Infos » d'une maquette, au même endroit que pour une prise : ce qu'Axolithe y a relevé, son écran, sa date, son chemin. */
import { noeud } from '../composants/noeud.mjs';
import { dateWord } from '../media-details.mjs';
import { formeDe } from './maquette-gestes.mjs';
import { tailleDite } from './maquette-ecrans.mjs';

const compte = lignes => {
  const defauts = lignes.filter(([sorte]) => sorte !== 'discret').length;
  return defauts ? `${defauts} ${defauts > 1 ? 'défauts' : 'défaut'}` : '';
};
/** Le relevé (`releveDit`, en lignes de journal) ; sans lui, ce que l'étape ou l'origine de la version en dit. */
function releve({ origine, erreur }, lignes) {
  const dites = lignes?.length ? lignes : [['discret', origine === 'remplacee' ? 'Ce que contenait le fichier avant votre retour à une autre version.' : erreur || 'Pas vérifiée.']],
    total = compte(dites);
  return noeud(
    'div',
    { classe: 'maquette-releve' },
    total && noeud('p', { classe: 'maquette-releve-titre', texte: total }),
    noeud('ul', {}, ...dites.map(([sorte, texte]) => noeud('li', { classe: sorte || null, texte }))),
  );
}
const ligne = (nom, ...valeur) => noeud('div', { classe: 'media-tile' }, noeud('dt', { classe: 'media-tile-name', texte: nom }), noeud('dd', { classe: 'media-tile-value' }, ...valeur));

/** `corps` : celui du panneau ; ce qu'il dit d'une prise reste caché pendant ce temps (maquette.css). */
export function infosDeLaMaquette({ corps }) {
  const element = noeud('div', { classe: 'maquette-infos' });
  corps.append(element);
  return {
    /** `lignes` : son relevé ; `null` : il se lit encore. */
    dire({ maquette, creeLe, lignes }) {
      const { ecran, chemin } = maquette;
      element.replaceChildren(
        lignes === null ? noeud('div', { classe: 'maquette-releve' }) : releve(maquette, lignes),
        noeud(
          'dl',
          { classe: 'media-facts' },
          ligne('Écran', formeDe(ecran), noeud('span', { texte: tailleDite(ecran) })),
          ligne('Date', noeud('span', { texte: dateWord(creeLe) })),
          noeud('div', { classe: 'maquette-chemin' }, noeud('dt', { texte: 'Fichier' }), noeud('dd', { classe: 'mono', texte: chemin })),
        ),
      );
    },
  };
}
