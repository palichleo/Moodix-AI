/**
 * Remettre les fichiers comme avant une réponse de Moodix, ou les rétablir : les mots de l'icône et de la question, et la
 * question elle-même, au bout du fil. Le serveur dit ce qui peut revenir et ce qui ne bouge pas (`/api/changements`).
 */
import { icone, noeud } from '../../composants/noeud.mjs';
import { blocDeDemande } from './bloc.mjs';
import { compte, visible } from './mots.mjs';

/** Au-delà, les noms d'une bulle sont comptés. */
const NOMMES = 12;

const SENS = {
  remettre: {
    icone: 'annule',
    nom: 'Remettre les fichiers comme avant cette réponse',
    oui: 'Remettre',
    fait: 'Fichiers remis',
    un: 'redevient comme avant.',
    plusieurs: 'redeviennent comme avant.',
  },
  retablir: {
    icone: 'retabl',
    nom: 'Rétablir les fichiers de cette réponse',
    oui: 'Rétablir',
    fait: 'Fichiers rétablis',
    un: 'redevient comme après cette réponse.',
    plusieurs: 'redeviennent comme après cette réponse.',
  },
};
/** Les mots d'un sens : `icone`, `nom` (sa bulle), `oui` (son bouton), `fait`. */
export const motsDe = sens => SENS[sens];

/** Pourquoi un fichier reste où il est, après son nom ; pourquoi plusieurs, après leur nombre. */
const RAISONS = {
  change: ['a changé depuis : il ne bouge pas.', 'ont changé depuis : ils ne bougent pas.'],
  'reponse-suivante': ['ne bouge pas : changé par une réponse suivante, à remettre d’abord.', 'ne bougent pas : changés par une réponse suivante, à remettre d’abord.'],
  absent: ['n’est plus là.', 'ne sont plus là.'],
  'place-prise': ['ne bouge pas : un autre fichier est à sa place.', 'ne bougent pas : un autre fichier est à leur place.'],
  'trop-gros': ['ne bouge pas : plus de 10 Mo, pas gardé.', 'ne bougent pas : plus de 10 Mo, pas gardés.'],
  'trop-ancien': ['ne bouge pas : trop ancien, plus gardé.', 'ne bougent pas : trop anciens, plus gardés.'],
  'pas-garde': ['n’a pas pu être gardé : il ne bouge pas.', 'n’ont pas pu être gardés : ils ne bougent pas.'],
  interrompu: ['ne bouge pas : Moodix a été coupé pendant ce changement.', 'ne bougent pas : Moodix a été coupé pendant ces changements.'],
  'disque-absent': ['ne bouge pas : son disque n’est pas branché.', 'ne bougent pas : leur disque n’est pas branché.'],
  refuse: ['ne bouge pas : refusé par le système.', 'ne bougent pas : refusés par le système.'],
};
/** Une raison que cette page ne connaît pas. */
const AUTRE = ['ne peut pas bouger.', 'ne peuvent pas bouger.'];

/** Des noms l'un sous l'autre, dans une bulle. */
function enBulle(noms) {
  const reste = noms.length - NOMMES;
  return [...(reste > 1 ? noms.slice(0, NOMMES) : noms), ...(reste > 1 ? [`et ${reste.toLocaleString('fr-FR')} autres`] : [])].map(visible).join('\n');
}

/** Ce qui ne bouge pas, une ligne par raison : `{texte, bulle}`. `laisses` : `{chemin, nom, raison}`. */
export function laissesDits(laisses) {
  const parRaison = new Map();
  for (const laisse of laisses) parRaison.set(laisse.raison, [...(parRaison.get(laisse.raison) ?? []), laisse]);
  return [...parRaison].map(([raison, siens]) => {
    const [un, plusieurs] = Object.hasOwn(RAISONS, raison) ? RAISONS[raison] : AUTRE;
    return siens.length === 1
      ? { texte: `${visible(siens[0].nom)} ${un}`, bulle: visible(siens[0].chemin ?? '') }
      : { texte: `${compte(siens.length, 'fichier')} ${plusieurs}`, bulle: enBulle(siens.map(sien => sien.nom)) };
  });
}

/** « 212 fichiers reviennent à leur place. » quand tous ont seulement changé de place ; '' : aucun ne revient. */
function revientDit(sens, combien, deplaces) {
  if (!combien) return '';
  const fichiers = compte(combien, 'fichier');
  if (sens === 'remettre' && deplaces === combien) return `${fichiers} ${combien > 1 ? 'reviennent à leur place.' : 'revient à sa place.'}`;
  return `${fichiers} ${SENS[sens][combien > 1 ? 'plusieurs' : 'un']}`;
}

/** Rien ne reviendrait, d'après la prévision du serveur. */
export const rienNeRevient = prevu => !prevu.reviennent && !prevu.retires?.length;

/** Ce que dit la question, d'après la prévision : `{titre, lignes: [{icone, texte, bulle}], oui, empeche}`. */
export function questionDite({ sens, reviennent, deplaces, retires = [], laisses = [], commande = false }) {
  const { nom, icone: signe, oui } = SENS[sens],
    revient = revientDit(sens, reviennent, deplaces),
    restent = laissesDits(laisses);
  return {
    titre: `${nom} ?`,
    lignes: [
      ...(revient ? [{ icone: signe, texte: revient, bulle: '' }] : []),
      ...(retires.length === 1 ? [{ icone: 'moins', texte: `${visible(retires[0])}, créé par Moodix, est retiré.`, bulle: '' }] : []),
      ...(retires.length > 1 ? [{ icone: 'moins', texte: `${compte(retires.length, 'fichier')} créés par Moodix sont retirés.`, bulle: enBulle(retires) }] : []),
      ...restent.map(ligne => ({ icone: 'x', ...ligne })),
      ...(commande && sens === 'remettre' ? [{ icone: 'x', texte: 'Ce que ses commandes ont changé d’autre ne revient pas.', bulle: '' }] : []),
    ],
    oui,
    // Pourquoi son bouton est grisé.
    empeche: rienNeRevient({ reviennent, retires }) ? restent.map(ligne => ligne.texte).join(' ') : '',
  };
}

/** Ce qui s'est passé autrement qu'annoncé ; '' : tout s'est fait comme dit. `prevu` : la prévision, `fait` : le résultat. */
export function ecartDit(prevu, fait) {
  const cle = ({ chemin, raison }) => `${raison} ${chemin}`,
    annonces = new Set((prevu.laisses ?? []).map(cle)),
    imprevus = (fait.laisses ?? []).filter(laisse => !annonces.has(cle(laisse))),
    retires = prevu.retires?.length ?? 0,
    autant = fait.revenus === prevu.reviennent + retires;
  if (autant && !imprevus.length) return '';
  const deplaces = !retires && prevu.deplaces === prevu.reviennent ? fait.revenus : 0;
  return [autant ? '' : revientDit(prevu.sens, fait.revenus, deplaces), ...laissesDits(imprevus).map(ligne => ligne.texte)].filter(Boolean).join(' ');
}

/**
 * L'icône sous une réponse, d'après ce que le serveur en dit : `{sens, icone, nom, empeche}` ; null : elle n'a changé aucun
 * fichier. `epuisee` : plus rien d'elle ne peut être remis, d'après le disque.
 */
export function iconeDite({ fichiers = [], aRemettre = 0, aRetablir = 0 }, epuisee = false) {
  if (!fichiers.length) return null;
  const sens = aRetablir && (!aRemettre || epuisee) ? 'retablir' : 'remettre',
    empeche = aRemettre || aRetablir ? '' : laissesDits(fichiers.filter(fichier => fichier.raison)).map(ligne => ligne.texte).join(' ');
  return { sens, icone: SENS[sens].icone, nom: SENS[sens].nom, empeche };
}

/** La question, d'après la prévision : `remettre()` et `laisser()` sont ses deux boutons. */
export function blocDeRemise(prevu, { remettre, laisser }) {
  const { titre, lignes, oui, empeche } = questionDite(prevu);
  return blocDeDemande({
    nom: titre,
    titre,
    corps: noeud(
      'div',
      { classe: 'remettre-liste' },
      ...lignes.map(ligne => noeud('p', {}, icone(ligne.icone, 'petite'), noeud('span', { texte: ligne.texte, data: ligne.bulle ? { tip: ligne.bulle } : {} }))),
    ),
    boutons: [
      { mot: oui, sorte: 'oui', action: remettre, eteint: empeche },
      { mot: 'Laisser', sorte: 'creux', action: laisser },
    ],
  });
}
