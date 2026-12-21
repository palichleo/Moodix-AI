/** Le plan de travail de Moodix AI (public/plan.mjs ; maquette « Moodix 2 », MdAgent, 20/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { panneauDuPlan, placeDuPlan, tachesLues } from '../public/plan.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, style: {}, hidden: false });
    Object.assign(this, { rect: { top: 0, right: 0, width: 0, height: 0 }, clientHeight: 0 });
  }
  get classList() {
    const self = this;
    return {
      contains: name => self.className.split(/\s+/).includes(name),
      toggle(name, on) {
        const names = new Set(self.className.split(/\s+/).filter(Boolean));
        if (on ?? !names.has(name)) names.add(name);
        else names.delete(name);
        self.className = [...names].join(' ');
      },
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getBoundingClientRect() {
    return this.rect;
  }
}
const node = (...args) => new Element(...args);

const PLAN = [
  { texte: 'Trouver l’export actuel', etat: 'faite' },
  { texte: 'Ajouter le format WebP', etat: 'en-cours' },
  { texte: 'Proposer le choix dans Archives', etat: 'a-faire' },
];

/** La zone de lecture de la maquette (1440 px moins rien à gauche), la conversation de 760 px au milieu. */
function monter({ montree = () => true, largeur = 1440 } = {}) {
  const zone = node('main', 'chat-area'),
    messages = node('div', 'messages');
  zone.rect = { top: 56, right: largeur, width: largeur, height: 844 };
  zone.clientHeight = 844;
  const gauche = (largeur - 760) / 2;
  messages.rect = { top: 56, right: gauche + 760, width: 760, height: 0 };
  const panneau = panneauDuPlan({ node, zone, messages, montree, view: {} });
  return { panneau, zone, messages };
}

/** Ce que chaque ligne montre : son état et son texte. */
const lignes = panneau =>
  panneau.element.children.map(ligne => [ligne.dataset.etat, ligne.children.find(c => c.className === 'chat-plan-text').textContent]);

test('seules les étapes qui ont leur forme sont lues', () => {
  assert.deepEqual(
    tachesLues([
      ...PLAN,
      { texte: '  ', etat: 'a-faire' },
      { texte: 'Annulée', etat: 'cancelled' },
      { etat: 'faite' },
      'texte seul',
      null,
    ]),
    PLAN,
  );
  assert.deepEqual(tachesLues(undefined), []);
  assert.deepEqual(tachesLues({ texte: 'a', etat: 'faite' }), []);
});

test('le cadre va en haut à droite de la zone, sans passer sur la conversation', () => {
  // La maquette : 28 px du bord droit et du haut, 220 px de large.
  assert.deepEqual(placeDuPlan({ top: 56, right: 1440, width: 1440 }, { right: 1100 }), { left: 1192, top: 84, width: 220 });
  // Moins de place : plus étroit, jusqu'à 160 px ; en deçà, laissé de côté.
  assert.deepEqual(placeDuPlan({ top: 0, right: 1000, width: 1000 }, { right: 780 }), { left: 796, top: 28, width: 176 });
  assert.equal(placeDuPlan({ top: 0, right: 960, width: 960 }, { right: 780 }), null);
  assert.equal(placeDuPlan({ top: 0, right: 0, width: 0 }, { right: 0 }), null);
});

test('le plan d’une réponse se montre, suit ses étapes, et s’en va à sa fin', () => {
  const { panneau } = monter();
  assert.equal(panneau.element.hidden, true);
  assert.equal(panneau.element.attributes['aria-label'], 'Plan');
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.equal(panneau.element.hidden, false);
  assert.deepEqual(lignes(panneau), [
    ['faite', 'Trouver l’export actuel'],
    ['en-cours', 'Ajouter le format WebP'],
    ['a-faire', 'Proposer le choix dans Archives'],
  ]);
  // L'étape en cours est dite au lecteur d'écran ; chaque étape dit son état avant son texte.
  assert.equal(panneau.element.children[1].attributes['aria-current'], 'step');
  assert.equal(panneau.element.children[0].children[1].textContent, 'Faite : ');
  assert.deepEqual(
    { left: panneau.element.style.left, top: panneau.element.style.top, width: panneau.element.style.width },
    { left: '1192px', top: '84px', width: '220px' },
  );
  assert.equal(panneau.element.style.maxHeight, '788px');
  // Une étape cochée : la liste entière est redessinée.
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN.map(t => ({ ...t, etat: 'faite' })) });
  assert.deepEqual(
    lignes(panneau).map(([etat]) => etat),
    ['faite', 'faite', 'faite'],
  );
  // La fin d'une autre réponse ne le retire pas ; la sienne, si.
  panneau.retirer('t0');
  assert.equal(panneau.element.hidden, false);
  panneau.retirer('t1');
  assert.equal(panneau.element.hidden, true);
  assert.deepEqual(panneau.element.children, []);
});

test('une liste vidée par le modèle retire le plan', () => {
  const { panneau } = monter();
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: [] });
  assert.equal(panneau.element.hidden, true);
});

test('(21/12) deux conversations répondent chacune avec son plan : seul celui de la conversation à l’écran est dessiné', () => {
  let ecran = 'c1';
  const { panneau } = monter({ montree: talkId => talkId === ecran });
  const AUTRE = [{ texte: 'Lancer les essais', etat: 'en-cours' }];
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  // Le plan de l'autre conversation arrive, puis avance : le cadre à l'écran n'est pas redessiné.
  const dessinees = panneau.element.children;
  panneau.montrer({ tourId: 't2', talkId: 'c2', taches: AUTRE });
  panneau.montrer({ tourId: 't2', talkId: 'c2', taches: [{ ...AUTRE[0], etat: 'faite' }] });
  assert.equal(panneau.element.children, dessinees);
  assert.equal(lignes(panneau).length, 3);
  assert.deepEqual(
    panneau.plans().map(plan => plan.tourId),
    ['t1', 't2'],
  );
  // L'autre conversation à l'écran : son plan à elle, où il en est.
  ecran = 'c2';
  panneau.suivre();
  assert.equal(panneau.element.hidden, false);
  assert.deepEqual(lignes(panneau), [['faite', 'Lancer les essais']]);
  // Une conversation sans plan : rien.
  ecran = 'c3';
  panneau.suivre();
  assert.equal(panneau.element.hidden, true);
  // La fin d'une réponse laisse le plan de l'autre.
  panneau.retirer('t2');
  ecran = 'c2';
  panneau.suivre();
  assert.equal(panneau.element.hidden, true);
  ecran = 'c1';
  panneau.suivre();
  assert.equal(panneau.element.hidden, false);
  assert.equal(lignes(panneau).length, 3);
  // Retirer sans réponse : tous s'en vont.
  panneau.montrer({ tourId: 't3', talkId: 'c2', taches: AUTRE });
  panneau.retirer();
  assert.deepEqual(panneau.plans(), []);
  assert.equal(panneau.element.hidden, true);
});

test('le plan suit la conversation à l’écran, et se met de côté quand la place manque', () => {
  let ecran = 'c1';
  const { panneau } = monter({ montree: talkId => talkId === ecran });
  panneau.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.equal(panneau.element.hidden, false);
  ecran = 'c2';
  panneau.suivre();
  assert.equal(panneau.element.hidden, true);
  ecran = 'c1';
  panneau.suivre();
  assert.equal(panneau.element.hidden, false);
  // Une fenêtre étroite : la conversation prend la place, le cadre est mis de côté.
  const etroit = monter({ largeur: 900 }).panneau;
  etroit.montrer({ tourId: 't1', talkId: 'c1', taches: PLAN });
  assert.ok(etroit.element.classList.contains('is-cramped'));
});
