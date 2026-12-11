import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { SystemLive, cardLine, memoryKind } from '../lib/system-live.mjs';
import { band, curve, gigabytes, size } from '../public/computer-live.mjs';

const MEBI = 1024 * 1024;
/** A `nvidia-smi` that writes what the test says, and says when it is stopped. */
function fakeSmi() {
  const runs = [];
  const spawnProcess = (file, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
    };
    runs.push({ file, args, child });
    return child;
  };
  return { runs, spawnProcess };
}

test('a line of nvidia-smi: the memory of the card in bytes, its load, its watts and its temperature', () => {
  assert.deepEqual(cardLine('9830, 12282, 4, 38.12, 46'), {
    vramUsed: 9830 * MEBI,
    vramTotal: 12282 * MEBI,
    load: 4,
    watts: 38.12,
    temperature: 46,
  });
  // A card that does not say its watts: what it says, the rest left out.
  assert.equal(cardLine('640, 12282, 1, [N/A], 34').watts, null);
  assert.equal(cardLine('No devices were found'), null);
  assert.deepEqual([memoryKind(34), memoryKind(26), memoryKind(0)], ['DDR5', 'DDR4', '']);
});

test('measured only while asked: one nvidia-smi a line a second, stopped fifteen seconds after the last question', async () => {
  const smi = fakeSmi();
  let now = 1000,
    holder = 'ai';
  const live = new SystemLive({ spawnProcess: smi.spawnProcess, idleMs: 40, now: () => now, who: () => holder });
  assert.equal(live.running, false, 'nothing measured before the page asks');
  assert.deepEqual(live.live(0).samples, []);
  assert.equal(smi.runs.length, 1);
  assert.deepEqual(smi.runs[0].args.slice(-2), ['-lms', '1000']);
  smi.runs[0].child.stdout.emit('data', '9830, 12282, 4, 38, 46\n640, 122');
  now = 2000;
  holder = 'creation';
  smi.runs[0].child.stdout.emit('data', '82, 1, 30, 40\n');
  const { samples } = live.live(0);
  assert.equal(samples.length, 2, 'a line cut in two is read once whole');
  assert.deepEqual(samples.map(sample => [sample.at, sample.who, sample.vramUsed / MEBI]), [
    [1000, 'ai', 9830],
    [2000, 'creation', 640],
  ]);
  assert.ok(samples.every(sample => sample.ramTotal > 0 && sample.ramUsed > 0));
  assert.deepEqual(live.live(1000).samples.map(sample => sample.at), [2000], 'only what came since');
  // No question for a while: stopped, and what was measured goes with it.
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(live.running, false);
  assert.equal(smi.runs[0].child.killed, true);
  assert.deepEqual(live.samples, []);
});

test('without a card NVIDIA, the memory of the computer alone, a measure a second; five minutes kept', async () => {
  const smi = fakeSmi();
  let now = 0;
  const live = new SystemLive({ spawnProcess: smi.spawnProcess, idleMs: 60000, now: () => now });
  live.touch();
  smi.runs[0].child.emit('error', new Error('ENOENT'));
  assert.ok(live.timer, 'measured by a timer instead');
  live.add(null);
  now = 6 * 60000;
  live.add(null);
  assert.equal(live.samples.length, 1, 'past five minutes, a measure goes');
  assert.equal(live.samples[0].vramUsed, undefined);
  live.stop();
  assert.equal(live.running, false);
});

test('what the computer is: its card, its memory, its processor, read once; the disk of the models each time', async () => {
  const asked = [];
  const execute = (file, args, options, done) => {
    asked.push(file);
    if (file === 'nvidia-smi') return done(null, 'NVIDIA GeForce RTX 4070 SUPER, 12282, 621.40\n');
    return done(null, '{"kind":34,"speed":6000,"rated":6400,"cores":14,"clock":3500}\r\n');
  };
  const live = new SystemLive({ execute, platform: 'win32', modelsDir: () => '' });
  const info = await live.info();
  assert.deepEqual(info.gpu, { name: 'RTX 4070 SUPER', memory: 12282 * MEBI, driver: '621.40' });
  assert.deepEqual([info.ram.kind, info.ram.speed], ['DDR5', 6000]);
  assert.deepEqual([info.cpu.cores, info.cpu.ghz], [14, 3.5]);
  assert.equal(info.disk, null, 'no folder of the models: nothing said of a disk');
  await live.info();
  assert.deepEqual(asked, ['nvidia-smi', 'powershell.exe'], 'read once');
  // No card, no Windows: nothing invented.
  const bare = new SystemLive({ execute: (file, args, options, done) => done(new Error('absent')), platform: 'linux' });
  const none = await bare.info();
  assert.equal(none.gpu, null);
  assert.deepEqual([none.ram.kind, none.ram.speed, none.cpu.cores], ['', null, null]);
});

test('(Cartes graphiques) every card, in the order of nvidia-smi, told apart by its UUID; asked again plainly by an older driver', async () => {
  const asked = [];
  const execute = (file, args, options, done) => {
    asked.push(args.join(' '));
    if (file !== 'nvidia-smi') return done(null, '{}');
    return done(
      null,
      'NVIDIA GeForce RTX 3090, 24576, 621.40, GPU-1a2b3c4d-0000-1111-2222-333344445555, 00000000:01:00.0, 8.6\r\n' +
        'NVIDIA GeForce RTX 4070 SUPER, 12282, 621.40, GPU-9f8e7d6c-0000-1111-2222-333344445555, 00000000:02:00.0, 8.9\r\n',
    );
  };
  const info = await new SystemLive({ execute, platform: 'win32' }).info({ disk: false });
  assert.match(asked[0], /uuid,pci\.bus_id,compute_cap/);
  assert.deepEqual(info.gpu, { name: 'RTX 3090', memory: 24576 * MEBI, driver: '621.40' }, 'the first card, as before');
  assert.deepEqual(info.gpus, [
    { id: 'GPU-1a2b3c4d-0000-1111-2222-333344445555', name: 'RTX 3090', memory: 24576 * MEBI, computeCap: 8.6 },
    { id: 'GPU-9f8e7d6c-0000-1111-2222-333344445555', name: 'RTX 4070 SUPER', memory: 12282 * MEBI, computeCap: 8.9 },
  ]);
  // A driver that refuses a field of the question answers nothing: the fields of before, the cards told by their place.
  const older = [];
  const plain = (file, args, options, done) => {
    if (file !== 'nvidia-smi') return done(null, '{}');
    older.push(args[0]);
    if (args[0].includes('uuid')) return done(new Error('Field "compute_cap" is not a valid field to query.'));
    done(null, 'NVIDIA GeForce RTX 2060, 6144, 456.71\nNVIDIA GeForce RTX 2060, 6144, 456.71\n');
  };
  const kept = await new SystemLive({ execute: plain, platform: 'linux' }).info({ disk: false });
  assert.equal(older.length, 2);
  assert.deepEqual(
    kept.gpus.map(card => [card.id, card.name, card.computeCap]),
    [
      ['index:0', 'RTX 2060', null],
      ['index:1', 'RTX 2060', null],
    ],
  );
});

test('the curves and the band of the page: five minutes wide, the same holder joined, nothing past the edges', () => {
  const now = 300000,
    samples = [
      { at: 0, vramUsed: 6, who: 'ai' },
      { at: 60000, vramUsed: 12, who: 'ai' },
      { at: 120000, vramUsed: 3, who: 'creation' },
      { at: 240000, vramUsed: 3, who: '' },
    ];
  assert.deepEqual(curve(samples, sample => sample.vramUsed, 12, now), [
    [0, 50],
    [60, 0],
    [120, 75],
    [240, 75],
  ]);
  assert.deepEqual(band(samples, now), [
    { who: 'ai', left: 0, width: 40 },
    { who: 'creation', left: 40, width: 40 },
  ]);
  assert.equal(gigabytes(9.8 * 1024 ** 3), '9,8');
  assert.equal(size(32 * 1024 ** 3), '32 Go');
});
