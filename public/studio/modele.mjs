/**
 * Le modèle de la colonne du Studio : son nom, et la liste des autres avec ce que chacun prend. La page ne connaît aucun
 * modèle : les mots viennent de ce que le serveur dit de ses entrées.
 */
import { eteindre, eteint, icone, noeud } from '../composants/noeud.mjs';
import { ouvrirMenu } from '../composants/menu.mjs';

const phrase = mots => {
  const dite = mots.filter(Boolean).join(', ');
  return dite.charAt(0).toUpperCase() + dite.slice(1);
};
const prend = (entree, media = 'image') => Boolean(entree?.count && (entree.media ?? ['image']).includes(media));

/** Ce qu'un modèle prend, en quelques mots : « Début, fin, sujets, réplique ». Rien à donner : ''. */
export function ceQuIlPrend(modele) {
  const roles = modele?.roles ?? {},
    source = roles.source;
  if (modele?.follows) return 'Remplace un personnage';
  if (modele?.verb === 'create_object') return source?.count > 1 ? 'Une image, d’autres vues' : 'Une image';
  if (modele?.settings?.some(reglage => reglage.key === 'lyrics')) return 'Musique, paroles';
  return phrase([
    modele?.layout && 'des boîtes à placer',
    prend(source) && (source.count > 1 ? `jusqu’à ${source.count} images à modifier` : 'une image à modifier'),
    prend(source, 'video') && !prend(source) && 'une vidéo',
    prend(roles.start_image) && 'début',
    prend(roles.end_image) && 'fin',
    prend(roles.reference) && (roles.reference.count > 1 ? 'sujets' : 'sujet'),
    prend(roles.dialogue, 'audio') && 'réplique',
  ]);
}

/**
 * Le bouton du modèle. `liste` : [{ id, nom, dit, note, eteint, bulle }] ; `choisi` : l'identifiant du modèle en main ;
 * `absent` : ses fichiers ne sont pas sur cet ordinateur ; `tenu` : pourquoi on ne peut pas en changer.
 */
export function boutonDuModele({ liste, choisi, change, absent = false, tenu = '', bulle = '' }) {
  const ici = liste.find(un => un.id === choisi) ?? liste[0],
    nom = noeud('span', { classe: 'coupe', texte: ici?.nom ?? '' }),
    element = noeud(
      'button',
      { classe: 'modele-bouton' + (absent ? ' absent' : ''), type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'Modèle : ' + (ici?.nom ?? ''), data: bulle ? { tip: bulle, nom: bulle } : {} },
      nom,
      ici?.note && noeud('span', { classe: 'modele-note mono', texte: ici.note }),
      icone('chev', 'petite'),
    );
  element.onclick = () => {
    if (eteint(element)) return;
    ouvrirMenu(
      element,
      liste.map(un => ({ mot: un.nom, dit: un.dit, note: un.note, eteint: un.eteint, bulle: un.bulle, choisi: un.id === choisi, action: () => un.id !== choisi && change(un.id) })),
      { nom: 'Modèle', aligne: 'start' },
    );
  };
  if (tenu) eteindre(element, tenu);
  return element;
}
