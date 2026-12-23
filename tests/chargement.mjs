/** La ligne « Le modèle se charge » : le temps, ce que le moteur dit, et le contexte plus petit qu'il propose (public/chat/chargement.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chargementDuModele } from '../public/chat/chargement.mjs';
import { poserPage } from './fixtures/page.mjs';

/** Une réponse qui attend son modèle : `dire(statut)` est ce que le serveur en dit une seconde plus tard. */
function attente(t, { accepter = async () => true, ...options } = {}) {
  poserPage(t);
  let heure = 0,
    battre = null,
    statut = { state: 'loading' };
  const dits = [],
    acceptes = [],
    body = document.createElement('div');
  const ligne = chargementDuModele({
    view: { trace: { charge: texte => dits.push(texte) }, body },
    etat: () => statut,
    accepter: contexte => {
      acceptes.push(contexte);
      return accepter(contexte);
    },
    now: () => heure,
    every: faire => {
      battre = faire;
      return () => (battre = null);
    },
    ...options,
  });
  return {
    ligne,
    body,
    acceptes,
    dit: () => dits.at(-1),
    texte: () => body.querySelector('.message-waiting')?.querySelector('span').textContent,
    bouton: () => body.querySelector('button'),
    dire(suivant) {
      statut = { state: 'loading', ...suivant };
      heure += 1000;
      battre?.();
    },
    bat: () => Boolean(battre),
  };
}

test('elle dit depuis quand, où il en est, et ce que le moteur dit de lui à la place de la phrase', t => {
  const r = attente(t, { attente: 'Les prises sont prêtes.' });
  r.ligne.show();
  assert.deepEqual([r.dit(), r.texte(), r.bouton()], ['Le modèle se charge · 0:00', 'Les prises sont prêtes.', null]);
  r.dire({ progress: 35, notice: 'Ce modèle sera lent.' });
  assert.deepEqual([r.dit(), r.texte(), r.bouton()], ['Le modèle se charge · 0:01 · 35 %', 'Ce modèle sera lent.', null]);
  r.ligne.stop();
  assert.deepEqual([r.dit(), r.body.children.length, r.bat()], ['', 0, false]);
});

test('un contexte plus petit est proposé d’un bouton, que seul un clic accepte', async t => {
  const r = attente(t);
  r.ligne.show();
  r.dire({ notice: 'Plus lent ainsi.', suggestedContext: 131072 });
  const bouton = r.bouton();
  assert.equal(bouton.textContent, 'Passer à 128 k');
  // Le même bouton d'une seconde à l'autre : un clic en cours n'est pas perdu.
  r.dire({ notice: 'Plus lent ainsi.', suggestedContext: 131072 });
  assert.equal(r.bouton(), bouton);
  assert.deepEqual(r.acceptes, []);
  bouton.onclick();
  bouton.onclick();
  await null;
  assert.deepEqual([r.acceptes, bouton.getAttribute('aria-disabled')], [[131072], 'true']);
  // Rouvert avec lui : plus rien à proposer.
  r.dire({ notice: '' });
  assert.equal(r.bouton(), null);
});

test('refusé par le serveur, il se clique de nouveau', async t => {
  const r = attente(t, { accepter: async () => false });
  r.ligne.show();
  r.dire({ suggestedContext: 65536 });
  r.bouton().onclick();
  await new Promise(fini => setTimeout(fini));
  assert.equal(r.bouton().getAttribute('aria-disabled'), null);
});
