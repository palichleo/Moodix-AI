/** Le plan de travail d'Axolithe, à droite du fil (public/chat/plan.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { lignesDuPlan, panneauDuPlan, placeDuPlan, tachesLues } from '../public/chat/plan.mjs';
import { poserPage } from './fixtures/page.mjs';

const PLAN = [
  { texte: 'Trouver l’export actuel', etat: 'faite' },
  { texte: 'Ajouter le format WebP', etat: 'en-cours' },
  { texte: 'Proposer le choix dans Archives', etat: 'a-faire' },
];

/** La zone de lecture de la maquette (1440 × 844), le fil de 728 px au milieu. */
function monter(t, { montree = () => true, attend = () => false, largeur = 1440 } = {}) {
  const { $ } = poserPage(t),
    zone = $('chat-area'),
    messages = $('messages'),
    gauche = (largeur - 728) / 2;
  zone.getBoundingClientRect = () => ({ top: 40, right: largeur, width: largeur, height: 844 });
  zone.clientHeight = 844;
  messages.getBoundingClientRect = () => ({ top: 40, right: gauche + 728, width: 728, height: 0 });
  const plan = panneauDuPlan({ zone, messages, montree, attend, view: {} });
  return { plan, element: plan.element, lignes: () => plan.element.children.map(ligne => [ligne.dataset.etat, ligne.children[1].textContent]) };
}

test('seules les étapes qui ont leur forme sont lues', () => {
  assert.deepEqual(tachesLues([...PLAN, { texte: '  ', etat: 'a-faire' }, { texte: 'Annulée', etat: 'cancelled' }, { etat: 'faite' }, 'texte seul', null]), PLAN);
  assert.deepEqual([tachesLues(undefined), tachesLues({ texte: 'a', etat: 'faite' })], [[], []]);
});

test('long, ses étapes déjà faites tiennent en une ligne ; court, chacune garde la sienne', () => {
  const de = (faites, reste) => [...Array.from({ length: faites }, (_, rang) => ({ texte: `Fait ${rang}`, etat: 'faite' })), ...Array.from({ length: reste }, (_, rang) => ({ texte: `Reste ${rang}`, etat: 'a-faire' }))];
  assert.equal(lignesDuPlan(de(4, 2)).length, 6);
  assert.deepEqual(lignesDuPlan(de(4, 3)).map(ligne => ligne.texte), ['4 étapes faites', 'Reste 0', 'Reste 1', 'Reste 2']);
  assert.equal(lignesDuPlan(de(1, 8)).length, 9, 'une seule faite : rien à résumer');
  assert.deepEqual(lignesDuPlan(de(8, 0)), [{ texte: '8 étapes faites', etat: 'faite' }]);
});

test('il va en haut à droite de la zone, sans passer sur la conversation ; sans la place, il se retire', () => {
  assert.deepEqual(placeDuPlan({ top: 40, right: 1440, width: 1440 }, { right: 1084 }), { left: 1174, top: 70, width: 238 });
  // Moins de place : plus étroit, jusqu'à 160 px.
  assert.deepEqual(placeDuPlan({ top: 0, right: 1000, width: 1000 }, { right: 780 }), { left: 796, top: 30, width: 176 });
  assert.equal(placeDuPlan({ top: 0, right: 960, width: 960 }, { right: 780 }), null);
  assert.equal(placeDuPlan({ top: 0, right: 0, width: 0 }, { right: 0 }), null);
});

test('le plan d’une réponse se montre, suit ses étapes, et s’en va à sa fin', t => {
  const { plan, element, lignes } = monter(t);
  assert.deepEqual([element.hidden, element.getAttribute('aria-label')], [true, 'Plan']);
  plan.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.equal(element.hidden, false);
  assert.deepEqual(lignes(), [['faite', 'Trouver l’export actuel'], ['en-cours', 'Ajouter le format WebP'], ['a-faire', 'Proposer le choix dans Archives']]);
  // Chaque étape dit son état au lecteur d'écran, et laquelle se fait.
  assert.deepEqual(element.children.map(ligne => [ligne.getAttribute('aria-label'), ligne.getAttribute('aria-current')]), [
    ['Faite : Trouver l’export actuel', null],
    ['En cours : Ajouter le format WebP', 'step'],
    ['À faire : Proposer le choix dans Archives', null],
  ]);
  assert.deepEqual(['left', 'top', 'width', 'maxHeight'].map(cote => element.style[cote]), ['1174px', '70px', '238px', '784px']);
  plan.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN.map(tache => ({ ...tache, etat: 'faite' })) });
  assert.deepEqual(lignes().map(([etat]) => etat), ['faite', 'faite', 'faite']);
  // La fin d'une autre réponse ne le retire pas ; la sienne, si. Une liste vidée par le modèle aussi.
  plan.retirer('t0');
  assert.equal(element.hidden, false);
  plan.retirer('t1');
  assert.deepEqual([element.hidden, element.children.length], [true, 0]);
  plan.montrer({ tourId: 't2', talkId: 'c1', taches: PLAN });
  plan.montrer({ tourId: 't2', talkId: 'c1', taches: [] });
  assert.equal(element.hidden, true);
});

test('Axolithe vous attend : l’étape en cours le dit par son signe, et reprend le sien ensuite', t => {
  let attend = false;
  const { plan, element } = monter(t, { attend: () => attend }),
    signes = () => element.children.map(ligne => ligne.children[0].className);
  plan.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.deepEqual(signes(), ['neuf signe fait', 'plan-ici', 'neuf signe a-venir']);
  attend = true;
  plan.suivre();
  assert.deepEqual(signes(), ['neuf signe fait', 'neuf signe a-vous', 'neuf signe a-venir']);
  attend = false;
  plan.suivre();
  assert.equal(signes()[1], 'plan-ici');
});

test('(21/12) deux conversations répondent chacune avec son plan : seul celui de la conversation à l’écran est dessiné', t => {
  let ecran = 'c1';
  const { plan, element, lignes } = monter(t, { montree: talkId => talkId === ecran }),
    AUTRE = [{ texte: 'Lancer les essais', etat: 'en-cours' }];
  plan.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  // Le plan de l'autre conversation arrive, puis avance : le cadre à l'écran n'est pas redessiné.
  const dessinees = [...element.children];
  plan.montrer({ tourId: 't2', talkId: 'c2', taches: AUTRE });
  plan.montrer({ tourId: 't2', talkId: 'c2', taches: [{ ...AUTRE[0], etat: 'faite' }] });
  assert.ok(element.children.every((ligne, rang) => ligne === dessinees[rang]));
  assert.deepEqual(plan.plans().map(un => un.tourId), ['t1', 't2']);
  ecran = 'c2';
  plan.suivre();
  assert.deepEqual(lignes(), [['faite', 'Lancer les essais']]);
  // Une conversation sans plan : rien. La fin d'une réponse laisse le plan de l'autre.
  ecran = 'c3';
  plan.suivre();
  assert.equal(element.hidden, true);
  plan.retirer('t2');
  ecran = 'c2';
  plan.suivre();
  assert.equal(element.hidden, true);
  ecran = 'c1';
  plan.suivre();
  assert.equal(lignes().length, 3);
  // Retirer sans réponse : tous s'en vont.
  plan.montrer({ tourId: 't3', talkId: 'c2', taches: AUTRE });
  plan.retirer();
  assert.deepEqual([plan.plans(), element.hidden], [[], true]);
});

test('une fenêtre étroite : la conversation prend la place, le plan se retire', t => {
  const { plan, element } = monter(t, { largeur: 1000 });
  plan.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.equal(element.hidden, true);
});
