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

/** « Bruitages (MOSS-SoundEffect v2) » : sa sorte, puis son nom. Un nom sans parenthèses n'a pas de sorte. */
export function sorteEtNom(entier = '') {
  const [, sorte, nom] = /^([^()]+?) \((.+)\)$/.exec(entier) ?? [];
  return sorte ? { sorte, nom } : { sorte: '', nom: entier };
}
/**
 * « Bruitages », « Musique » : une touche par sorte de modèle ; null quand il n'y en a pas deux. `modeles` : [{ id, name }] ;
 * `tenu` : pourquoi on ne peut pas changer. La touche d'une sorte prend son premier modèle présent.
 */
export function touchesDesSortes({ modeles, choisi, change, tenu = '' }) {
  const sortes = Map.groupBy(modeles, ({ name }) => sorteEtNom(name).sorte);
  sortes.delete('');
  if (sortes.size < 2) return null;
  return noeud(
    'div',
    { classe: 'modele-sortes', role: 'group', 'aria-label': 'Sorte de son' },
    ...[...sortes].map(([sorte, siens]) => {
      const ici = siens.some(({ id }) => id === choisi),
        touche = noeud('button', { type: 'button', classe: 'modele-sorte', 'aria-pressed': String(ici), texte: sorte });
      touche.onclick = () => !eteint(touche) && !ici && change((siens.find(un => !un.missing && !un.unavailable) ?? siens[0]).id);
      if (tenu) eteindre(touche, tenu);
      return touche;
    }),
  );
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
  // Un nom coupé est entier dans la bulle, avec ce qu'elle disait déjà.
  element.addEventListener?.('pointerover', () => {
    if (eteint(element)) return;
    const dit = [nom.scrollWidth > nom.clientWidth + 1 && nom.textContent, bulle].filter(Boolean).join('\n');
    if (dit) element.dataset.tip = dit;
    else delete element.dataset.tip;
  });
  if (tenu) eteindre(element, tenu);
  return element;
}
