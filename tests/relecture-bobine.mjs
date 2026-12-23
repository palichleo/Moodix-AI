import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CAST_LIMITS, recastTodo } from '../public/distribution-model.mjs';

// (Relecture du 06/12, claude_design/relecture/RELECTURE-BOBINE.md) Ce que la relecture de la Distribution, de la voix
// et de la conversation du Studio a trouvé et prouvé : un test par défaut.
const C = '11111111-1111-4111-8111-111111111111',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
  take = n => ({ conversationId: C, runId: id(n), output: 0 }),
  folder = () => mkdtemp(join(tmpdir(), 'relecture-'));

test('(relecture D2, not changed) a subject put by hand that is also the picture of a member goes with it', () => {
  // Kept as it is (a choice for Léo): the Distribution cannot tell it from the picture it gave.
  const mia = { id: id(1), kind: 'character', name: 'Mia', aliases: [], always: '', pictures: [take(7)] };
  let todo = recastTodo({ prompt: 'A quiet harbour', subjects: [take(7)] }, [mia]);
  assert.deepEqual(todo.subjects, [take(7)]);
  todo = recastTodo({ ...todo, prompt: 'Mia in the harbour' }, [mia]);
  todo = recastTodo({ ...todo, prompt: 'A quiet harbour' }, [mia]);
  assert.equal(todo.subjects, undefined);
});

test('(relecture P1) a text is read once for the same Distribution, not at each change of a bobine', async () => {
  const { castOf, mentions, recastMontage } = await import('../public/distribution-model.mjs');
  const members = Array.from({ length: 50 }, (_, n) => ({
      id: id(n),
      kind: n % 3 ? 'character' : 'place',
      name: 'Membre' + n,
      aliases: ['alias' + n],
      always: '',
      pictures: [take(100 + n)],
    })),
    text = 'Membre3 climbs the stairs; alias7 waits.',
    first = mentions(text, members);
  assert.equal(mentions(text, members), first, 'the same reading, kept');
  assert.deepEqual(first.map(item => text.slice(item.start, item.end)), ['Membre3', 'alias7']);
  assert.ok(Object.isFrozen(first));
  // Another Distribution (a member changed: a new list): read again.
  const changed = members.map(member => (member.id === id(7) ? { ...member, aliases: [] } : member));
  assert.deepEqual(mentions(text, changed).map(item => item.id), [id(3)]);
  // A bobine read again after one change: what did not change is not read again (2 ms, against 50 before).
  const plans = Array.from({ length: 200 }, (_, n) => ({
    id: id(5000 + n),
    kind: 'video',
    from: 0,
    to: 5,
    todo: { prompt: `${text} Membre${n % 50} by the sea.` },
  }));
  const recast = recastMontage({ plans }, members);
  const names = castOf(plans[10].todo.prompt, null, members).map(member => member.name);
  assert.deepEqual(names, ['Membre7', 'Membre10', 'Membre3']);
  // (Its own work: a clock would count the others' too, on a machine under load.)
  const began = process.cpuUsage();
  for (let turn = 0; turn < 10; turn++) recastMontage(recast, members);
  const { user, system } = process.cpuUsage(began);
  assert.ok((user + system) / 1000 < 250, 'ten readings of a bobine of 200 takes in less than 250 ms');
});
