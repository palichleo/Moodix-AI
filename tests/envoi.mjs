// « Que se passe-t-il si j'envoie, et pourquoi est-ce grisé ? » (public/chat/envoi.mjs) : une réponse par situation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { etatDeLEnvoi } from '../public/chat/envoi.mjs';
import { savedUser } from '../public/chat/fil/relire.mjs';
import { tourParLeServeur } from '../public/tours.mjs';

const LIBRE = { connecte: true, moteur: 'ready', dictee: { occupe: false } },
  dit = situation => {
    const { retenue, grise, cache, nom, bulle } = etatDeLEnvoi({ ...LIBRE, ...situation });
    return [Boolean(retenue), grise ? 'grisé' : cache ? 'caché' : 'part', nom, bulle];
  };

test('une saisie libre part, vide elle est grisée ; ce qui la retient se dit', () => {
  assert.deepEqual(dit({ ecrit: true }), [false, 'part', 'Envoyer le message', 'Envoyer (Entrée)']);
  assert.deepEqual(dit({ joint: true }), [false, 'part', 'Envoyer le message', 'Envoyer (Entrée)']);
  assert.deepEqual(dit({}), [false, 'grisé', 'Envoyer le message', 'Envoyer (Entrée)']);
  assert.deepEqual(dit({ ecrit: true, operation: true }), [true, 'grisé', 'Envoyer le message', 'Attendez la fin de l’opération en cours.']);
});

test('pendant la réponse d’ici, un message écrit attend au serveur ; sans rien d’écrit, Envoyer laisse sa place à Arrêter', () => {
  assert.deepEqual(dit({ repond: true, prend: true, ecrit: true }), [true, 'part', 'Envoyer le message', 'Envoyer (Entrée)']);
  assert.equal(etatDeLEnvoi({ ...LIBRE, repond: true, prend: true }).cache, true);
  // Une proposition attend : le message lui répond.
  assert.deepEqual(dit({ repond: true, propose: true, ecrit: true }), [false, 'part', 'Envoyer le message', 'Envoyer (Entrée)']);
});

test('la dictée : la flèche la finit et envoie, sauf quand autre chose retient le message', () => {
  const dictee = { occupe: true, bulle: 'Finir et envoyer', attendre: 'Attendez la dictée.' };
  for (const situation of [{ dictee }, { dictee, repond: true, prend: true }])
    assert.deepEqual(dit(situation).slice(1), ['part', 'Finir et envoyer', 'Finir et envoyer']);
  assert.deepEqual(dit({ dictee, connecte: false }), [true, 'grisé', 'Envoyer le message', 'Attendez la dictée.']);
});

test('un message jamais parti que le fil montre est dit au serveur, qui le garde ; repris dans la saisie, non', async () => {
  const vous = content => ({ role: 'user', content }),
    axolithe = { role: 'assistant', content: 'Un.' },
    part = async (avant, plus = {}) => {
      let corps;
      const api = async (route, demande) => {
        if (route === 'tours') corps = demande;
        throw new Error('assez');
      };
      const rien = new Proxy(() => rien, { get: (_, nom) => (nom === 'then' ? undefined : nom === Symbol.iterator ? function* () {} : rien) });
      await tourParLeServeur({ api, fil: { ecouter: () => () => {} }, ui: rien, view: rien, signal: new AbortController().signal, poser() {}, history: [...avant, vous('Trois ?')], content: 'Trois ?', ...plus }).catch(() => {});
      return corps.auFil === true;
    };
  assert.equal(await part([vous('Un ?'), axolithe, vous('Deux ?')]), true);
  assert.equal(await part([vous('Un ?'), axolithe]), false);
  assert.equal(await part([vous('Un ?'), axolithe, { ...vous('Une note.'), internal: true }]), false);
  assert.equal(await part([vous('Un ?'), axolithe, vous('Deux ?')], { regenerer: true }), false);
});

test('ce qui était collé part avec le message (`message.colle`), et un message lu le garde pour la saisie', async () => {
  const part = async plus => {
    let corps;
    const api = async (route, demande) => {
      if (route === 'tours') corps = demande;
      throw new Error('assez');
    };
    const rien = new Proxy(() => rien, { get: (_, nom) => (nom === 'then' ? undefined : nom === Symbol.iterator ? function* () {} : rien) });
    await tourParLeServeur({ api, fil: { ecouter: () => () => {} }, ui: rien, view: rien, signal: new AbortController().signal, poser() {}, history: [{ role: 'user', content: 'Lis ceci' }], content: 'Lis ceci', ...plus }).catch(() => {});
    return corps.message;
  };
  assert.deepEqual(await part({ colle: [[4, 8]] }), { role: 'user', content: 'Lis ceci', colle: [[4, 8]] });
  assert.deepEqual(await part({}), { role: 'user', content: 'Lis ceci' });
  const garde = { role: 'user', content: 'Lis ceci', colle: [[4, 8]] };
  assert.deepEqual(savedUser(garde).colles, ['ceci']);
  assert.deepEqual(savedUser({ ...garde, content: [{ type: 'text', text: 'Lis ceci' }] }).colles, ['ceci']);
  assert.equal('colles' in savedUser({ role: 'user', content: 'Lis ceci' }), false);
});
