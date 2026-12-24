// « Que se passe-t-il si j'envoie, et pourquoi est-ce grisé ? » (public/chat/envoi.mjs) : une réponse par situation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { etatDeLEnvoi } from '../public/chat/envoi.mjs';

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
