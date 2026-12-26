/**
 * Remettre les fichiers comme avant une réponse d'Axolithe, ou les rétablir : les mots de l'icône et de la question, et la
 * question elle-même, à la place de la saisie ; celle, aussi, que pose une réponse qui va partir. Le serveur dit ce qui peut revenir
 * et ce qui ne bouge pas (`/api/changements`).
 */
import { listeDesFichiers } from './fichiers.mjs';
import { compte, visible } from './mots.mjs';
import { blocDeQuestion } from './question.mjs';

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
/** Les mots d'un sens : `icone`, `nom` (sa bulle), `oui` (sa réponse), `fait`. */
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
  interrompu: ['ne bouge pas : Axolithe a été coupé pendant ce changement.', 'ne bougent pas : Axolithe a été coupé pendant ces changements.'],
  'disque-absent': ['ne bouge pas : son disque n’est pas branché.', 'ne bougent pas : leur disque n’est pas branché.'],
  refuse: ['ne bouge pas : refusé par le système.', 'ne bougent pas : refusés par le système.'],
};
/** Une raison que cette page ne connaît pas. */
const AUTRE = ['ne peut pas bouger.', 'ne peuvent pas bouger.'];

/** Ce qui ne bouge pas, une raison à la fois, dans l'ordre où elles se rencontrent : `{siens, dit}`, `dit` se met après leur nombre. */
function parRaison(laisses) {
  const siens = new Map();
  for (const laisse of laisses) siens.set(laisse.raison, [...(siens.get(laisse.raison) ?? []), laisse]);
  return [...siens].map(([raison, eux]) => ({ siens: eux, dit: (Object.hasOwn(RAISONS, raison) ? RAISONS[raison] : AUTRE)[eux.length > 1 ? 1 : 0] }));
}
/** Les mêmes en une phrase par raison ; seul, un fichier est nommé. `laisses` : `{chemin, nom, raison}`. */
export const laissesDits = laisses =>
  parRaison(laisses)
    .map(({ siens, dit }) => `${siens.length === 1 ? visible(siens[0].nom) : compte(siens.length, 'fichier')} ${dit}`)
    .join(' ');

/** « 212 fichiers reviennent à leur place. » quand tous ont seulement changé de place ; '' : aucun ne revient. */
function revientDit(sens, combien, deplaces) {
  if (!combien) return '';
  const fichiers = compte(combien, 'fichier');
  if (sens === 'remettre' && deplaces === combien) return `${fichiers} ${combien > 1 ? 'reviennent à leur place.' : 'revient à sa place.'}`;
  return `${fichiers} ${SENS[sens][combien > 1 ? 'plusieurs' : 'un']}`;
}

/** Rien ne reviendrait, d'après la prévision du serveur. */
export const rienNeRevient = prevu => !prevu.reviennent && !prevu.retires?.length;

/** Les fichiers dont parle la question : « 213 fichiers » ; « fichier », quand il est seul. */
function fichiersDits({ reviennent, retires = [], laisses = [] }) {
  const total = reviennent + retires.length + laisses.length;
  return { seul: total === 1, mot: total === 1 ? 'fichier' : compte(total, 'fichier') };
}
const saufDit = combien => (combien ? `, sauf ${combien.toLocaleString('fr-FR')}` : '');
/** Ce que la réponse entraîne : « Vos fichiers redeviennent comme avant, sauf 2 ». */
export function suiteDite(prevu) {
  const { sens, reviennent, laisses = [] } = prevu,
    sauf = saufDit(laisses.length),
    { seul } = fichiersDits(prevu);
  // Il n'y avait rien avant : ce qui a été créé s'en va, et cela se dit.
  if (!reviennent) return seul ? 'Il sera supprimé : Axolithe l’a créé' : `Ils seront supprimés${sauf} : Axolithe les a créés`;
  return `${seul ? 'Votre fichier redevient' : 'Vos fichiers redeviennent'} comme ${sens === 'remettre' ? 'avant' : 'après cette réponse'}${sauf}`;
}

const sansPoint = phrase => phrase.replace(/\.$/, '');
/**
 * Ce que montre « 213 fichiers », d'après la prévision et ce que le serveur dit des fichiers de la réponse : d'abord ce qui ne
 * reviendra pas et pourquoi, puis ce qui sera supprimé, puis ce qui revient. `[{titre, rangs}]` (fichiers.mjs).
 */
export function groupesDe({ sens, laisses = [], commande = false }, fichiers) {
  const remettre = sens === 'remettre',
    restent = new Set(laisses.map(laisse => laisse.chemin)),
    // (Déjà dans ce sens-là, il n'est pas concerné.)
    bougent = fichiers.filter(({ etat, chemin }) => etat !== (remettre ? 'remis' : 'fait') && !restent.has(chemin)),
    place = ({ quoi, chemin, de }) => (quoi !== 'deplace' ? { ici: chemin } : remettre ? { ici: chemin, apres: de } : { ici: de, apres: chemin }),
    groupe = (siens, un, plusieurs) => (siens.length ? [{ titre: `${siens.length.toLocaleString('fr-FR')} ${sansPoint(siens.length > 1 ? plusieurs : un)}`, rangs: siens.map(place) }] : []),
    de = quoi => bougent.filter(fichier => fichier.quoi === quoi);
  return [
    ...parRaison(laisses).map(({ siens, dit }) => ({ titre: `${compte(siens.length, 'fichier')} ${sansPoint(dit)}`, rangs: siens.map(({ chemin }) => ({ ici: chemin })) })),
    ...(commande && remettre ? [{ titre: 'Ce que ses commandes ont changé d’autre ne revient pas', rangs: [] }] : []),
    ...(remettre
      ? [
          ...groupe(de('cree'), 'sera supprimé : créé par Axolithe', 'seront supprimés : créés par Axolithe'),
          ...groupe(de('deplace'), 'revient à sa place', 'reviennent à leur place'),
          ...groupe(de('modifie'), SENS.remettre.un, SENS.remettre.plusieurs),
        ]
      : groupe(bougent, SENS.retablir.un, SENS.retablir.plusieurs)),
  ];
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
  return [autant ? '' : revientDit(prevu.sens, fait.revenus, deplaces), laissesDits(imprevus)].filter(Boolean).join(' ');
}

/**
 * L'icône sous une réponse, d'après ce que le serveur en dit : `{sens, icone, nom, empeche}` ; null : elle n'a changé aucun
 * fichier. `epuisee` : plus rien d'elle ne peut être remis, d'après le disque.
 */
export function iconeDite({ fichiers = [], aRemettre = 0, aRetablir = 0 }, epuisee = false) {
  if (!fichiers.length) return null;
  const sens = aRetablir && (!aRemettre || epuisee) ? 'retablir' : 'remettre',
    empeche = aRemettre || aRetablir ? '' : laissesDits(fichiers.filter(fichier => fichier.raison));
  return { sens, icone: SENS[sens].icone, nom: SENS[sens].nom, empeche };
}

/** Une question sur ces fichiers : `debut` et `fin` entourent leur nombre, qui ouvre leur liste. */
function blocDesFichiers({ debut, fin, reponses }, prevu, fichiers) {
  const phrase = [debut, { mot: fichiersDits(prevu).mot, ouvre: () => listeDesFichiers(groupesDe(prevu, fichiers)) }, fin];
  return blocDeQuestion({ nom: phrase.map(morceau => morceau.mot ?? morceau).join(''), phrase, reponses, duClic: true });
}
/** La question, d'après la prévision (`prevu`) et les `fichiers` de la réponse : `remettre()` et `laisser()`, ses deux réponses. */
export function blocDeRemise(prevu, fichiers, { remettre, laisser }) {
  const { oui } = SENS[prevu.sens],
    reponses = [
      { mot: oui, suite: suiteDite(prevu), eteint: rienNeRevient(prevu) ? sansPoint(laissesDits(prevu.laisses ?? [])) : '', action: remettre },
      { mot: 'Ne rien changer', sortie: true, action: laisser },
    ];
  return blocDesFichiers({ debut: `${oui} ${fichiersDits(prevu).seul ? 'le' : 'les'} `, fin: prevu.sens === 'remettre' ? ' comme avant cette réponse ?' : ' de cette réponse ?', reponses }, prevu, fichiers);
}

/** Les deux gestes qui font partir une réponse, par leur icône (chat/saisie/repartir.mjs, `takeBack`). */
const PARTIR = { refaire: 'régénérer', ecrit: 'modifier' };
/**
 * La réponse va partir, et avec elle ce qui remettrait ses fichiers : `annuler()`, `garder()` et `renoncer()`. `geste` : `refaire` ou
 * `ecrit`.
 */
export function blocDuDepart(geste, prevu, fichiers, { annuler, garder, renoncer }) {
  const { seul } = fichiersDits(prevu),
    reponses = [
      { mot: 'Annuler les changements', suite: suiteDite(prevu), action: annuler },
      { mot: 'Garder les changements', suite: 'Vous ne pourrez plus les annuler', action: garder },
      { mot: `Ne pas ${PARTIR[geste]}`, sortie: true, action: renoncer },
    ];
  return blocDesFichiers({ debut: `Avant de ${PARTIR[geste]}, que faire ${seul ? 'du' : 'des'} `, fin: ` changé${seul ? '' : 's'} par cette réponse ?`, reponses }, prevu, fichiers);
}

/** Des réponses parties, leurs fichiers remis : `fichiers`, ce que le serveur en dit ; « Vos fichiers sont comme avant, sauf 2. » */
export function remisDits(fichiers) {
  const restent = fichiers.filter(({ etat }) => etat !== 'remis').length;
  return `${fichiers.length === 1 ? 'Votre fichier est' : 'Vos fichiers sont'} comme avant${saufDit(restent)}.`;
}
