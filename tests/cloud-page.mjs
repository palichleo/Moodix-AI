/**
 * (0.6.677, cloud-moteur, étape 8) Une création payante lancée du Studio ou d'une bobine : sa fenêtre dit CLOUD, le modèle,
 * le compte, le prix, et attend le clic. Jamais de départ tout seul, et l'accord de cette demande à ce prix ne part qu'avec
 * lui (public/prix.mjs). Dans le Chat, c'est sa demande qui le dit (tests/creations.mjs).
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { accepterLePrix } from '../public/prix.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const demande = (plus = {}) => ({
  requestId: 'r1',
  approvalToken: 'a1',
  workflowName: 'Seedance 2.0 Mini',
  args: { prompt: 'A red fox runs through snow.', duration: 5 },
  notes: ['Seedance 2.0 Mini ne fait pas 20 s : la proposition est de 15 s.'],
  cloud: {
    model: 'Seedance 2.0 Mini',
    accountName: 'OpenRouter',
    priceLabel: '≈ 0,38 $ les 5 s',
    limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.'],
    agreement: { token: 'accord', usd: 0.378 },
  },
  ...plus,
});

/** La petite page, avec la fenêtre du prix de la vraie. */
function monter(t) {
  const page = poserPage(t);
  for (const id of ['tool-title', 'tool-name', 'tool-arguments', 'tool-once', 'tool-deny', 'welcome']) page.$(id);
  const fenetre = Object.assign(page.$('tool-dialog'), {
    ouverte: false,
    showModal() {
      this.ouverte = true;
    },
    close() {
      this.ouverte = false;
    },
  });
  return { ...page, fenetre };
}

test('la fenêtre d’une création CLOUD existe dans la page, sans « Toujours autoriser »', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const id of ['tool-dialog', 'tool-title', 'tool-name', 'tool-arguments', 'tool-once', 'tool-deny']) assert.match(html, new RegExp(`id="${id}"`));
});

test('la fenêtre d’une création CLOUD : prix, compte, accord au clic seulement', async t => {
  const { $, fenetre } = monter(t);
  let reponse;
  const fin = accepterLePrix(demande(), new AbortController().signal).then(accepte => (reponse = accepte));
  assert.equal(fenetre.ouverte, true);
  assert.equal($('tool-title').textContent, 'Création CLOUD · Confirmer ?');
  assert.equal($('tool-name').textContent, 'Seedance 2.0 Mini · CLOUD · OpenRouter · ≈ 0,38 $ les 5 s');
  for (const dit of ['A red fox runs through snow.', 'Durée : 5 s', 'Prix : ≈ 0,38 $ les 5 s, payé par votre compte OpenRouter', 'elle sera payée', 'la proposition est de 15 s'])
    assert.ok($('tool-arguments').textContent.includes(dit), dit);
  assert.equal($('tool-once').textContent, 'Créer · ≈ 0,38 $ les 5 s');
  await attendre(60);
  assert.equal(reponse, undefined, 'rien ne part tout seul');
  $('tool-once').click();
  await fin;
  assert.deepEqual([reponse, fenetre.ouverte], [true, false]);
});

test('refusée, ou la fenêtre fermée : non ; arrêtée avant la réponse, elle n’est plus demandée', async t => {
  const { $, fenetre } = monter(t);
  for (const refuser of [() => $('tool-deny').click(), () => fenetre.dire('cancel')]) {
    const fin = accepterLePrix(demande(), new AbortController().signal);
    refuser();
    assert.deepEqual([await fin, fenetre.ouverte], [false, false]);
  }
  const arret = new AbortController(),
    fin = accepterLePrix(demande(), arret.signal);
  arret.abort(new Error('Arrêtée'));
  await assert.rejects(fin, /Arrêtée/);
  assert.equal(fenetre.ouverte, false);
});

/** `runInStudio` de app.js, avec une page et un serveur d'essai. */
async function lanceurDuStudio(deps) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    debut = source.indexOf('async function runInStudio('),
    corps = source.slice(debut, source.indexOf('\n}', debut) + 2);
  assert.ok(debut >= 0);
  return new Function(...Object.keys(deps), `${corps}\nreturn runInStudio;`)(...Object.values(deps));
}

test('une création CLOUD lancée du Studio : toujours la fenêtre du prix, et son accord part avec elle', async t => {
  const { $ } = monter(t),
    partis = [],
    creations = [];
  const runInStudio = await lanceurDuStudio({
    accepterLePrix,
    api: async (route, body) => {
      partis.push([route, body]);
      return { json: async () => ({ id: 'job' }) };
    },
    state: { conversationId: 'c', creations: { duStudio: async ({ partir }) => (creations.push(await partir()), { record: { id: 'r' } }) } },
    shownHere: () => true,
    $,
    assistantMessage: () => ({}),
    messagesOf: () => null,
    unsentNote: () => {},
    turnActions: () => {},
    contextMeter: { schedule() {} },
  });
  const proposee = demande(),
    options = { signal: new AbortController().signal, onProgress: () => {} };

  const refusee = runInStudio(proposee, options);
  $('tool-deny').click();
  assert.deepEqual(await refusee, { record: null, denied: true });
  assert.deepEqual(partis, [['tools/cancel', { requestId: 'r1' }]]);
  assert.deepEqual(creations, []);

  partis.length = 0;
  const acceptee = runInStudio(proposee, options);
  await attendre(20);
  assert.deepEqual(partis, [], 'le « Générer » du Studio ne vaut pas l’accord');
  $('tool-once').click();
  assert.deepEqual(await acceptee, { record: { id: 'r' }, failed: false, error: '' });
  assert.deepEqual(partis, [
    ['tools/execute', { requestId: 'r1', approvalToken: 'a1', permission: 'once', studio: true, trace: 'studio', cloudAgreement: { token: 'accord', usd: 0.378 } }],
  ]);
});
