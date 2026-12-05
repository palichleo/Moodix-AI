import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Distribution } from '../lib/distribution.mjs';
import { CAST_LIMITS, recastTodo } from '../public/distribution-model.mjs';
import { setupDistribution } from '../public/distribution.mjs';

// (Relecture du 06/12, claude_design/relecture/RELECTURE-BOBINE.md) Ce que la relecture de la Distribution, de la voix
// et de la conversation du Studio a trouvé et prouvé : un test par défaut.
const C = '11111111-1111-4111-8111-111111111111',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
  take = n => ({ conversationId: C, runId: id(n), output: 0 }),
  folder = () => mkdtemp(join(tmpdir(), 'relecture-'));

test('(relecture D1) a deleted project gives all its members to « Sans projet », none lost past the limit', async t => {
  const dir = await folder();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cast = new Distribution({ dir }),
    project = '33333333-3333-4333-8333-333333333333';
  for (let n = 0; n < 50; n++) await cast.save('inbox', { name: 'Gardé ' + n });
  for (let n = 0; n < 20; n++) await cast.save(project, { name: 'Venu ' + n, always: 'line ' + n });
  await cast.moveProject(project, 'inbox');
  const names = (await cast.read('inbox')).members.map(member => member.name);
  assert.equal(names.length, 70, 'the 20 members of the deleted project are all in « Sans projet »');
  assert.ok(names.includes('Venu 19'));
  // Past the limit, a new member is refused as before; a member that is there is still changed.
  await assert.rejects(cast.save('inbox', { name: 'Encore un' }), error => error.status === 400);
  const one = (await cast.read('inbox')).members.find(member => member.name === 'Venu 3');
  assert.equal((await cast.save('inbox', { ...one, always: 'changed' })).always, 'changed');
  assert.equal(CAST_LIMITS.members, 60);
});

test('(relecture D2, not changed) a subject put by hand that is also the picture of a member goes with it', () => {
  // Kept as it is (a choice for Léo): the Distribution cannot tell it from the picture it gave.
  const mia = { id: id(1), kind: 'character', name: 'Mia', aliases: [], always: '', pictures: [take(7)] };
  let todo = recastTodo({ prompt: 'A quiet harbour', subjects: [take(7)] }, [mia]);
  assert.deepEqual(todo.subjects, [take(7)]);
  todo = recastTodo({ ...todo, prompt: 'Mia in the harbour' }, [mia]);
  todo = recastTodo({ ...todo, prompt: 'A quiet harbour' }, [mia]);
  assert.equal(todo.subjects, undefined);
});
