import test from 'node:test';
import assert from 'node:assert/strict';
import { restauration } from '../public/conversations/restaurer.mjs';
import { arret } from '../public/fenetre/arret.mjs';
import { poserLeMonde } from './fixtures/axolithe.mjs';

test('the page goes on when the conversation of before cannot be taken back, and says so (0.6.287)', async t => {
  // Une session telle que le serveur la rend : sa conversation, sans message.
  const entiere = ({ prompt, aside, asides, ...plus }) => ({
      messages: [],
      archiveSnapshot: null,
      images: [],
      conversationId: prompt,
      prompt,
      ...plus,
      ...(aside && { aside: entiere(aside) }),
      ...(asides && { asides: asides.map(entiere) }),
    }),
    rien = () => {};
  poserLeMonde({ document: { createDocumentFragment: () => ({ append: rien }) } }, t);
  const page = routes => {
    const champs = { 'live-status': { textContent: '' }, prompt: { value: '' }, messages: { childNodes: [], replaceChildren: rien } },
      state = { historyItems: [], miseAJour: { installeeDite: () => seen.band++, revenue: raison => seen.revenues.push(raison) } },
      seen = {
        notices: [],
        calls: [],
        revenues: [],
        band: 0,
        live: champs['live-status'],
        // Ce qui est revenu : les conversations de côté, puis celle de la page.
        get restored() {
          return [...[...(state.asides?.values() ?? [])].map(aside => 'aside ' + aside.draft.text), ...(state.reprise ? ['session ' + champs.prompt.value] : [])];
        },
      };
    const context = {
      api: async route => {
        seen.calls.push(route);
        if (routes[route] instanceof Error) throw routes[route];
        return { json: async () => (route === 'updates/session' && routes[route] ? entiere(routes[route]) : routes[route]) };
      },
      notice: text => seen.notices.push(text),
      state,
      $: id => champs[id],
      contextMeter: { schedule: rien },
    };
    for (const nom of ['renderTranscript', 'turnActions', 'unsentNote', 'sansReponse', 'setConversationTitle', 'tabLine', 'renderAttachments', 'updateControls', 'renderHistory', 'scrollToBottom', 'suivreCelleQuiSeFait', 'offerDetached'])
      context[nom] = rien;
    return { seen, restore: restauration(context).restoreUpdate };
  };
  const kept = { prompt: 'brouillon', aside: { prompt: 'de côté' } };

  // The server could not answer: said, and the start of the page is not cut short (nothing thrown).
  const failing = page({ 'updates/session': new Error('Erreur locale inattendue.') });
  await failing.restore();
  assert.deepEqual(failing.seen.notices, ['Reprise de la conversation interrompue : Erreur locale inattendue.']);
  assert.deepEqual([failing.seen.restored, failing.seen.calls], [[], ['updates/session']]);

  // Taken back, but the copy could not be let go: the conversation is on the page, and it is said.
  const stuck = page({ 'updates/session': kept, 'updates/session/clear': new Error('Disque plein.') });
  await stuck.restore();
  assert.deepEqual(stuck.seen.restored, ['aside de côté', 'session brouillon']);
  assert.deepEqual(stuck.seen.notices, ['Reprise de la conversation interrompue : Disque plein.']);

  // And as before: nothing kept, « Redémarrer », an update that succeeded, one that did not.
  const none = page({ 'updates/session': null });
  await none.restore();
  assert.deepEqual([none.seen.calls, none.seen.notices, none.seen.restored], [['updates/session'], [], []]);
  const restarted = page({ 'updates/session': { ...kept, restarted: true }, 'updates/session/clear': {} });
  await restarted.restore();
  assert.equal(restarted.seen.live.textContent, 'Application redémarrée. Conversation restaurée.');
  assert.deepEqual(restarted.seen.calls, ['updates/session', 'updates/session/clear']);
  const updated = page({ 'updates/session': kept, 'updates/session/clear': {}, 'updates/install': { state: 'done' } });
  await updated.restore();
  assert.deepEqual([updated.seen.band, updated.seen.notices], [1, []]);
  const back = page({
    'updates/session': kept,
    'updates/session/clear': {},
    'updates/install': { state: 'rolled-back', error: 'La version précédente a été restaurée.' },
  });
  await back.restore();
  assert.deepEqual([back.seen.band, back.seen.revenues], [0, ['La version précédente a été restaurée.']]);
  // (22/12) Sans l'historique, toutes celles mises de côté reviennent (`aside` : la session d'un Axolithe d'avant).
  const several = page({ 'updates/session': { prompt: 'ici', asides: [{ prompt: 'une' }, { prompt: 'deux' }], restarted: true }, 'updates/session/clear': {} });
  await several.restore();
  assert.deepEqual(several.seen.restored, ['aside une', 'aside deux', 'session ici']);
});

test('a restart that never happened gives up the copy it kept for the page (0.6.357)', async t => {
  // `answers`: what /api/bootstrap says at each look (a token, or nothing: no instance answers then).
  const page = answers => {
    const seen = { calls: [], notices: [], barre: [], rendues: [], reloaded: 0, looks: 0 },
      node = { textContent: '', hidden: false, dataset: {}, disabled: false, close() {}, showModal() {} };
    let now = 0;
    const context = {
      state: { token: 'jeton-a', closingApp: false, miseAJour: { redemarre: oui => seen.barre.push(oui) } },
      $: () => node,
      // (0.6.800) What the settings hold in hand is kept before the restart: nothing here.
      settingsKept: async () => {},
      // (24/12) Un refus se dit dans les Paramètres, dans l’avis une fois fermés, comme ici.
      settingsRefused: error => seen.notices.push(error.message),
      updateControls() {},
      persistConversation: async () => true,
      historiqueEcrit: async () => {},
      sessionOfPage: () => ({ prompt: 'brouillon' }),
      api: async route => {
        seen.calls.push(route);
        return { json: async () => ({}) };
      },
      notice: text => seen.notices.push(text),
      rendreLaSession: async (token, session, restarted) => seen.rendues.push([token, session.prompt, restarted]),
      rechargerApres: () => seen.reloaded++,
    };
    poserLeMonde({
      // Each wait of the page is 30 s of its clock: four looks before its two minutes are over.
      setTimeout: done => {
        now += 30000;
        done();
      },
      Date: { now: () => now },
      fetch: async () => {
        const token = answers[Math.min(seen.looks++, answers.length - 1)];
        if (!token) throw new TypeError('fetch failed');
        return { json: async () => ({ token }) };
      },
    }, t);
    return { seen, restart: arret(context).restartApplication };
  };
  // The launcher was refused, or gave up: the same instance answers to the end. Its copy stayed, and the next
  // loading of the page took back an older conversation, « Application redémarrée. Conversation restaurée. ».
  const stayed = page(['jeton-a']);
  await stayed.restart();
  assert.deepEqual(stayed.seen.calls, ['relaunch', 'updates/session/clear']);
  assert.deepEqual([stayed.seen.reloaded, stayed.seen.notices.length], [0, 1]);
  assert.match(stayed.seen.notices[0], /^Axolithe n’a pas redémarré/);
  assert.deepEqual(stayed.seen.barre, [true, false]);
  // It left and nothing came back: no instance to ask, and its copy is what the next one gives the page.
  const gone = page(['jeton-a', null]);
  await gone.restart();
  assert.deepEqual(gone.seen.calls, ['relaunch']);
  assert.match(gone.seen.notices[0], /^Axolithe n’a pas redémarré/);
  // Started again: the page loads again from the new instance, which holds the copy.
  const back = page(['jeton-a', null, 'jeton-b']);
  await back.restart();
  assert.deepEqual([back.seen.calls, back.seen.reloaded, back.seen.notices], [['relaunch'], 1, []]);
  // (22/12) Ce qui a été écrit pendant ce temps lui est donné.
  assert.deepEqual(back.seen.rendues, [['jeton-b', 'brouillon', true]]);
});
