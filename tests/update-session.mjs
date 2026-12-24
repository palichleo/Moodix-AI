import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('the page goes on when the conversation of before cannot be taken back, and says so (0.6.287)', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    from = source.indexOf('async function restoreUpdate()'),
    body = source.slice(from, source.indexOf('/**', from));
  const page = routes => {
    const seen = { notices: [], calls: [], restored: [], revenues: [], band: 0, live: { textContent: '' } };
    const context = {
      api: async route => {
        seen.calls.push(route);
        if (routes[route] instanceof Error) throw routes[route];
        return { json: async () => routes[route] };
      },
      restoreAside: aside => seen.restored.push('aside ' + aside.prompt),
      restoreSession: saved => seen.restored.push('session ' + saved.prompt),
      notice: text => seen.notices.push(text),
      brouillonsDeRetour: brouillons => brouillons,
      state: { miseAJour: { installeeDite: () => seen.band++, revenue: raison => seen.revenues.push(raison) } },
      $: () => seen.live,
    };
    runInNewContext(body, context);
    return { seen, restore: () => context.restoreUpdate() };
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
  // (22/12) Sans l'historique, toutes celles mises de côté reviennent (`aside` : la session d'un Moodix d'avant).
  const several = page({ 'updates/session': { prompt: 'ici', asides: [{ prompt: 'une' }, { prompt: 'deux' }], restarted: true }, 'updates/session/clear': {} });
  await several.restore();
  assert.deepEqual(several.seen.restored, ['aside une', 'aside deux', 'session ici']);
});

test('a restart that never happened gives up the copy it kept for the page (0.6.357)', async () => {
  const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = source.indexOf('async function restartApplication('),
    body = source.slice(from, source.indexOf('\n}\n', from) + 3);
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
      // (24/12) La bobine aussi ; et un refus se dit dans les Paramètres, dans l’avis une fois fermés, comme ici.
      bobineGardee: async () => {},
      settingsRefused: error => seen.notices.push(error.message),
      updateControls() {},
      persistConversation: async () => true,
      historyWrite: Promise.resolve(),
      compactSession: value => value,
      sessionOfPage: () => ({ prompt: 'brouillon' }),
      api: async route => {
        seen.calls.push(route);
        return { json: async () => ({}) };
      },
      notice: text => seen.notices.push(text),
      rendreLaSession: async (token, session, restarted) => seen.rendues.push([token, session.prompt, restarted]),
      rechargerApres: () => seen.reloaded++,
      // Each wait of the page is 30 s of its clock: four looks before its two minutes are over.
      setTimeout: done => {
        now += 30000;
        done();
      },
      Date: { now: () => now },
      AbortSignal,
      fetch: async () => {
        const token = answers[Math.min(seen.looks++, answers.length - 1)];
        if (!token) throw new TypeError('fetch failed');
        return { json: async () => ({ token }) };
      },
    };
    runInNewContext(body, context);
    return { seen, restart: () => context.restartApplication() };
  };
  // The launcher was refused, or gave up: the same instance answers to the end. Its copy stayed, and the next
  // loading of the page took back an older conversation, « Application redémarrée. Conversation restaurée. ».
  const stayed = page(['jeton-a']);
  await stayed.restart();
  assert.deepEqual(stayed.seen.calls, ['relaunch', 'updates/session/clear']);
  assert.deepEqual([stayed.seen.reloaded, stayed.seen.notices.length], [0, 1]);
  assert.match(stayed.seen.notices[0], /^Moodix n’a pas redémarré/);
  assert.deepEqual(stayed.seen.barre, [true, false]);
  // It left and nothing came back: no instance to ask, and its copy is what the next one gives the page.
  const gone = page(['jeton-a', null]);
  await gone.restart();
  assert.deepEqual(gone.seen.calls, ['relaunch']);
  assert.match(gone.seen.notices[0], /^Moodix n’a pas redémarré/);
  // Started again: the page loads again from the new instance, which holds the copy.
  const back = page(['jeton-a', null, 'jeton-b']);
  await back.restart();
  assert.deepEqual([back.seen.calls, back.seen.reloaded, back.seen.notices], [['relaunch'], 1, []]);
  // (22/12) Ce qui a été écrit pendant ce temps lui est donné.
  assert.deepEqual(back.seen.rendues, [['jeton-b', 'brouillon', true]]);
});
