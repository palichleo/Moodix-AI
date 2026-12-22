import test from 'node:test';
import assert from 'node:assert/strict';
import { memeBobine, reunir } from '../public/studio/reunir.mjs';

const C = '11111111-1111-4111-8111-111111111111',
  prise = n => ({ conversationId: C, runId: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, output: 0 });
const aCreer = (id, at, secondes, prompt = '', plus = {}) => ({ id, at, kind: 'video', from: 0, to: secondes, todo: { prompt }, ...plus });
const faite = (id, at, secondes, n) => ({ id, at, kind: 'video', source: prise(n), from: 0, to: secondes, frame: 'fit', volume: 1 });
const bobine = (plans, plus = {}) => ({ schemaVersion: 1, id: 'b', name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, plans, sounds: [], updatedAt: '1', ...plus });
const dits = ({ plans }) => plans.map(({ id, at, to, from, source, todo }) => [id, at, Math.round((to - from) * 1000) / 1000, source ? 'faite' : todo.prompt]);

test('changée d’un seul côté : la bobine est la sienne, telle que le serveur l’écrit ou non', () => {
  const base = bobine([aCreer('1', 0, 5, 'Un phare'), aCreer('2', 5, 5, 'La mer')]),
    la = bobine([aCreer('1', 0, 5, 'Un phare'), aCreer('2', 5, 8, 'La mer'), aCreer('3', 13, 5, 'Un gardien')], { updatedAt: '2', name: 'Le gardien', format: '9:16', width: 768, height: 1344 }),
    ici = bobine([aCreer('1', 0, 5, 'Un phare, sous la pluie'), aCreer('2', 5, 5, 'La mer')]);
  assert.deepEqual(reunir(base, base, la), la);
  assert.deepEqual({ ...reunir(base, ici, base), updatedAt: '1' }, ici);
  // (Le serveur écrit le cadre et le volume, la page non : ce n'est pas un changement.)
  const ecrite = bobine(base.plans.map(plan => ({ ...plan, frame: 'fit', volume: 1 })));
  assert.equal(memeBobine(base, ecrite), true);
  assert.equal(memeBobine(base, la), false);
  assert.deepEqual(dits(reunir(ecrite, base, la)), dits(la));
});

test('changée des deux côtés : ce que chacun a changé, posé ou retiré reste', () => {
  const base = bobine([aCreer('1', 0, 5, 'Un phare'), aCreer('2', 5, 5, 'La mer'), aCreer('3', 10, 5, 'Le soir')]),
    ici = bobine([aCreer('1', 0, 5, 'Un phare, sous la pluie'), aCreer('3', 5, 5, 'Le soir'), aCreer('4', 10, 3, 'Ajouté ici')], { name: 'Mon film' }),
    la = bobine([aCreer('1', 0, 5, 'Un phare'), aCreer('2', 5, 5, 'La mer'), aCreer('3', 10, 8, 'Le soir'), aCreer('5', 18, 2, 'Ajouté là')], { updatedAt: '2', width: 1920, height: 1088 }),
    reunie = reunir(base, ici, la);
  assert.deepEqual(dits(reunie), [['1', 0, 5, 'Un phare, sous la pluie'], ['3', 5, 8, 'Le soir'], ['4', 13, 3, 'Ajouté ici'], ['5', 18, 2, 'Ajouté là']]);
  assert.deepEqual([reunie.name, reunie.width, reunie.updatedAt], ['Mon film', 1920, '2']);
  // Le même plan, chaque réglage à celui qui l'a changé ; tous les deux : comme ici.
  const un = reunir(base, bobine([aCreer('1', 0, 5, 'Ici', { todo: { prompt: 'Ici', model: 'wan22' } }), ...base.plans.slice(1)]), bobine([aCreer('1', 0, 7, 'Là'), ...base.plans.slice(1).map(plan => ({ ...plan, at: plan.at + 2 }))])).plans[0];
  assert.deepEqual([un.to, un.todo], [7, { prompt: 'Ici', model: 'wan22' }]);
  // Retiré ici, changé là : il reste retiré ; retiré là, changé ici : il reste.
  assert.deepEqual(dits(reunir(base, bobine([base.plans[0], base.plans[1]]), la)).map(([id]) => id), ['1', '2', '5']);
  assert.deepEqual(dits(reunir(base, ici, bobine([base.plans[1], base.plans[2]]))).map(([id]) => id), ['1', '3', '4']);
});

test('une prise faite là prend sa place ; son plan changé ici pendant ce temps est à refaire, la prise en attendant', () => {
  const base = bobine([aCreer('1', 0, 5, 'Un phare'), aCreer('2', 5, 5, 'La mer')], { sounds: [{ id: 's', source: prise(9), track: 'effects', at: 6, from: 0, to: 2, volume: 1 }] }),
    la = bobine([faite('1', 0, 5.04, 50), aCreer('2', 5.04, 5, 'La mer')], { sounds: [{ ...base.sounds[0], at: 6.04 }] });
  // Autre chose a changé ici, un plan est ajouté au bout : ce qui se touchait se touche encore.
  const ici = { ...base, plans: [base.plans[0], aCreer('2', 5, 5, 'La mer, la nuit'), aCreer('3', 10, 4, 'Le jour')] },
    reunie = reunir(base, ici, la);
  assert.deepEqual(dits(reunie), [['1', 0, 5.04, 'faite'], ['2', 5.04, 5, 'La mer, la nuit'], ['3', 10.04, 4, 'Le jour']]);
  assert.equal(reunie.sounds[0].at, 6.04);
  // Ce plan-là changé ici.
  for (const [quoi, plan] of [
    ['son texte', aCreer('1', 0, 5, 'Un phare éteint')],
    ['sa durée', aCreer('1', 0, 8, 'Un phare')],
    ['son image de début', aCreer('1', 0, 5, 'Un phare', { photos: { start: prise(3) } })],
    ['son modèle', aCreer('1', 0, 5, '', { todo: { prompt: 'Un phare', model: 'wan22' } })],
  ]) {
    const [premier] = reunir(base, { ...base, plans: [plan, base.plans[1]] }, la).plans;
    assert.deepEqual([premier.todo, premier.photos, premier.replaces], [plan.todo, plan.photos, { source: prise(50), from: 0, to: 5.04 }], quoi);
  }
  // Ce que la page y range d'elle-même (une image de la Distribution, le guide de sa caméra) ne la refait pas.
  const [rangee] = reunir(base, { ...base, plans: [aCreer('1', 0, 5, '', { todo: { prompt: 'Un phare', subjects: [prise(4)], cast: { given: [prise(4)] }, studio: { draft: { seed: '' }, extra: { args: {}, guide: { ball: {} } } } } }), base.plans[1]] }, la).plans;
  assert.deepEqual([rangee.source, rangee.todo], [prise(50), undefined]);
  // Son cadre et son volume ne la refont pas.
  const [cadree] = reunir(base, { ...base, plans: [{ ...base.plans[0], frame: 'fill', volume: 0.5 }, base.plans[1]] }, la).plans;
  assert.deepEqual([cadree.source, cadree.frame, cadree.volume, cadree.todo], [prise(50), 'fill', 0.5, undefined]);
});

test('un plan fait en plusieurs prises : celle que le serveur a posée y est une fois, le reste attend sous le même plan', () => {
  const base = bobine([aCreer('1', 0, 30, 'Un long plan')]),
    reste = (id, at) => aCreer(id, at, 10, '', { todo: { prompt: 'Un long plan', suite: true } }),
    la = bobine([faite('a', 0, 20, 50), reste('1', 20)]);
  assert.deepEqual(dits(reunir(base, base, la)), [['a', 0, 20, 'faite'], ['1', 20, 10, 'Un long plan']]);
  // La page l'a posée elle aussi, sous un autre nom.
  assert.deepEqual(dits(reunir(base, bobine([faite('b', 0, 20, 50), reste('1', 20)]), la)), [['a', 0, 20, 'faite'], ['1', 20, 10, 'Un long plan']]);
});
