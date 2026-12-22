/** La page rechargée revient où elle était (public/fenetre/retour.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CLE, CLE_STUDIO, retourALOnglet } from '../public/fenetre/retour.mjs';

const ICI = 'a1111111-1111-4111-8111-111111111111',
  NEUVE = 'c3333333-3333-4333-8333-333333333333';
/** La mémoire d'un onglet. */
function onglet() {
  const gardes = new Map();
  return {
    gardes,
    getItem: cle => gardes.get(cle) ?? null,
    setItem: (cle, valeur) => gardes.set(cle, valeur),
    removeItem: cle => gardes.delete(cle),
  };
}
/** Une page qui montre `etat`, et ce qu'on lui fait faire. */
function page(memoire, etat = {}) {
  const faits = [],
    ici = { conversationId: ICI, projectId: 'inbox', view: 'chat', ...etat },
    retour = retourALOnglet({
      etat: () => ici,
      connue: id => id === ICI,
      projetConnu: id => ['inbox', 'espace'].includes(id),
      ouvrir: async id => faits.push(['ouvrir', id]),
      choisirLeProjet: id => faits.push(['projet', id]),
      montrer: lieu => faits.push(['montrer', lieu]),
      memoire,
    });
  return { ...retour, faits };
}
/** La page rechargée ne part sur rien. */
const rechargee = memoire => page(memoire, { conversationId: null });

test('un rechargement revient où était l’onglet : sa conversation et son lieu, lus une fois', async () => {
  const memoire = onglet();
  page(memoire, { view: 'studio' }).garder();
  assert.deepEqual(JSON.parse(memoire.getItem(CLE)), { conversationId: ICI, projectId: 'inbox', view: 'studio' });
  const revenue = rechargee(memoire);
  assert.equal(await revenue.reprendre(), true);
  assert.deepEqual(revenue.faits, [
    ['ouvrir', ICI],
    ['montrer', 'studio'],
  ]);
  assert.equal(memoire.gardes.has(CLE), false, 'lu une fois');
});

test('ce qui s’écrivait au Studio revient avant sa conversation ; trop gros pour la mémoire de l’onglet, le reste revient', async () => {
  const memoire = onglet(),
    faits = [],
    avecStudio = garde => {
      const options = { etat: () => ({ conversationId: garde ? ICI : null, projectId: 'inbox', view: 'studio' }), connue: () => true, projetConnu: () => true };
      return retourALOnglet({ ...options, memoire, ouvrir: async id => faits.push(['ouvrir', id]), choisirLeProjet: () => {}, montrer: lieu => faits.push(['montrer', lieu]), studio: () => ({ garder: () => garde, reprendre: rendu => faits.push(['studio', rendu]) }) });
    };
  avecStudio({ laisses: [[ICI, { drafts: { image: { prompt: 'Un phare' } } }]] }).garder();
  await avecStudio(null).reprendre();
  assert.deepEqual(faits.splice(0), [['studio', { laisses: [[ICI, { drafts: { image: { prompt: 'Un phare' } } }]] }], ['ouvrir', ICI], ['montrer', 'studio']]);
  const poser = memoire.setItem;
  memoire.setItem = (cle, valeur) => {
    if (cle === CLE_STUDIO) throw new Error('QuotaExceededError');
    poser(cle, valeur);
  };
  avecStudio({ laisses: [] }).garder();
  await avecStudio(null).reprendre();
  assert.deepEqual(faits, [['ouvrir', ICI], ['montrer', 'studio']]);
});

test('(0.6.183) rechargée dans la Bobine, elle revient dans la Bobine ; dans le Chat, sur sa conversation seule', async () => {
  for (const [view, attendu] of [
    ['bobine', [['ouvrir', ICI], ['montrer', 'bobine']]],
    ['chat', [['ouvrir', ICI]]],
  ]) {
    const memoire = onglet();
    page(memoire, { view }).garder();
    const revenue = rechargee(memoire);
    await revenue.reprendre();
    assert.deepEqual(revenue.faits, attendu);
  }
});

test('un nouvel onglet ouvre l’accueil', async () => {
  const neuf = rechargee(onglet());
  assert.equal(await neuf.reprendre(), false);
  assert.deepEqual(neuf.faits, []);
});

test('une conversation jamais enregistrée n’est pas gardée ; son projet l’est', async () => {
  const memoire = onglet();
  page(memoire, { conversationId: NEUVE, projectId: 'espace', view: 'library' }).garder();
  const revenue = rechargee(memoire);
  assert.equal(await revenue.reprendre(), true);
  assert.deepEqual(revenue.faits, [
    ['projet', 'espace'],
    ['montrer', 'library'],
  ]);
});

test('une page qui montre déjà une conversation (après une mise à jour) la garde', async () => {
  const memoire = onglet();
  page(memoire, { view: 'studio' }).garder();
  const reprise = page(memoire);
  assert.equal(await reprise.reprendre(), false);
  assert.deepEqual(reprise.faits, []);
});

test('une mémoire refusée ou abîmée n’empêche rien : l’accueil', async () => {
  const refusee = {
    getItem: () => {
      throw new Error('refusée');
    },
    setItem: () => {
      throw new Error('refusée');
    },
    removeItem() {},
  };
  page(refusee).garder();
  assert.equal(await rechargee(refusee).reprendre(), false);
  const abimee = onglet();
  abimee.setItem(CLE, '{');
  assert.equal(await rechargee(abimee).reprendre(), false);
});
