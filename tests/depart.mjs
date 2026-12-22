import test from 'node:test';
import assert from 'node:assert/strict';
import { seraitPerdu } from '../public/fenetre/depart.mjs';

/** Une page où tout est au serveur ou sur le disque. */
const page = (plus = {}) => ({
  saveHistory: true,
  messages: [{ role: 'user', content: 'Bonjour' }],
  images: [],
  videos: [],
  turns: new Map(),
  asides: new Map(),
  ...plus,
});
const aCote = plus => new Map([['autre', { messages: [], ...plus }]]);

test('une réponse et des créations que le serveur a : aucune question', () => {
  assert.equal(seraitPerdu(page()), false);
  assert.equal(seraitPerdu(page({ generating: true, turns: new Map([['ici', {}]]) })), false);
  for (const kind of ['studio', 'action', 'follow'])
    assert.equal(seraitPerdu(page({ creating: true, work: { kind } })), false, kind);
});

test('historique éteint : une réponse en cours, des messages montrés ou mis de côté', () => {
  const eteint = plus => page({ saveHistory: false, messages: [], ...plus });
  assert.equal(seraitPerdu(eteint()), false);
  assert.equal(seraitPerdu(eteint({ turns: new Map([['ici', {}]]) })), true);
  assert.equal(seraitPerdu(eteint({ messages: [{ role: 'user', content: 'Bonjour' }] })), true);
  assert.equal(seraitPerdu(eteint({ asides: aCote({ messages: [{}] }) })), true);
});

test('une conversation pas encore enregistrée', () => {
  assert.equal(seraitPerdu(page({ savingHistory: true })), true);
  assert.equal(seraitPerdu(page({ historyDirty: true })), true);
  assert.equal(seraitPerdu(page({ asides: aCote({ historyDirty: true }) })), true);
});

test('un fichier en train de s’envoyer', () => {
  assert.equal(seraitPerdu(page({ resourceWorking: true })), true);
  assert.equal(seraitPerdu(page({ preparing: true })), true);
});

test('un message ou une création que le serveur n’a pas encore', () => {
  assert.equal(seraitPerdu(page({ turns: new Map([['ici', { aPartir: true }]]) })), true);
  assert.equal(seraitPerdu(page({ work: { kind: 'action', aPartir: true } })), true);
});

test('ce qui est tapé ou joint sans être envoyé, ici ou dans une autre conversation', () => {
  assert.equal(seraitPerdu(page(), { saisie: '  ' }), false);
  assert.equal(seraitPerdu(page(), { saisie: 'Un renard' }), true);
  assert.equal(seraitPerdu(page({ images: [{}] })), true);
  assert.equal(seraitPerdu(page({ videos: [{}] })), true);
  assert.equal(seraitPerdu(page({ draftsLeft: new Map([['autre', { text: 'Un renard' }]]) })), true);
  assert.equal(seraitPerdu(page({ asides: aCote({ draft: { text: '', images: [{}] } }) })), true);
  assert.equal(seraitPerdu(page({ asides: aCote({ draft: { text: '', images: [] } }) })), false);
});

test('les prises d’une série encore à créer, et la dictée', () => {
  assert.equal(seraitPerdu(page(), { serie: { stage: 'paused', done: 1, total: 3 } }), true);
  assert.equal(seraitPerdu(page(), { dictee: true }), true);
});
