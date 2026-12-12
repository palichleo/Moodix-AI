import { execFile, spawn } from 'node:child_process';
import { freemem, totalmem, cpus } from 'node:os';
import { readdir, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { smiId } from './gpu-devices.mjs';

/**
 * (0.6.663) L'ordinateur en direct, for Paramètres › Application › Ordinateur et moteurs (parametres-refonte-
 * maquette.md, 05/12): four boxes (the card, the memory, the processor, the disk of the models), three curves on the
 * last five minutes (the memory of the card, its load with its watts and its temperature, the memory) and, under
 * the first, who held the card: Moodix AI, a creation or the dictation.
 *
 * Measured only while the page is open: the first question starts one `nvidia-smi` that writes a line a second
 * (`-lms 1000`), the memory is read with it; the measures stop fifteen seconds after the last question, and what
 * was measured goes with them. Without a card NVIDIA, the memory of the computer alone. What cannot be read is not
 * said (no AMD, no Mac card: the page shows nothing for it).
 */
const QUERY = 'memory.used,memory.total,utilization.gpu,power.draw,temperature.gpu';
const MEBI = 1024 * 1024;
const number = value => {
  const parsed = Number.parseFloat(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
};
/** One line of `nvidia-smi --query-gpu=…` (MiB, %, W, °C), or null. */
export function cardLine(line) {
  const parts = String(line).split(',');
  if (parts.length < 5) return null;
  const [used, total, load, watts, temperature] = parts.map(number);
  if (used === null || total === null) return null;
  return { vramUsed: used * MEBI, vramTotal: total * MEBI, load, watts, temperature };
}
/** The kind of memory a number of SMBIOS says (Win32_PhysicalMemory.SMBIOSMemoryType), or ''. */
export function memoryKind(code) {
  return { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5', 35: 'LPDDR5' }[Number(code)] || '';
}

export class SystemLive {
  /**
   * who(): who holds the card now ('ai', 'creation', 'dictation' or ''); modelsDir(): the folder of the models;
   * idleMs: the measures stop that long after the last question; keepMs: what is kept (five minutes).
   * (Cartes graphiques) card(): the card measured when there are several (its identifier, the generation's), null for
   * every line nvidia-smi writes, as with one card.
   */
  constructor({
    who = () => '',
    card = () => null,
    modelsDir = () => '',
    platform = process.platform,
    spawnProcess = spawn,
    execute = execFile,
    idleMs = 15000,
    keepMs = 5 * 60000,
    now = Date.now,
  } = {}) {
    Object.assign(this, { who, card, modelsDir, platform, spawnProcess, execute, idleMs, keepMs, now });
    // The card measured now (null: what nvidia-smi writes, one card).
    this.measured = null;
    this.samples = [];
    this.child = null;
    this.timer = null;
    this.idle = null;
    this.fixed = null;
  }
  get running() {
    return Boolean(this.child || this.timer);
  }
  /** A question of the page: the measures go on (started if they were not), for fifteen seconds more. */
  touch() {
    if (!this.running) this.start();
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.idleMs);
    this.idle.unref?.();
  }
  start() {
    this.samples = [];
    this.child = null;
    let card = null,
      buffer = '';
    // (Cartes graphiques) Several cards: the generation's alone, never a sample of one after a sample of the other.
    this.measured = this.wanted();
    try {
      const child = this.spawnProcess(
        'nvidia-smi',
        [
          '--query-gpu=' + QUERY,
          '--format=csv,noheader,nounits',
          '-lms',
          '1000',
          ...(this.measured ? ['--id=' + smiId(this.measured)] : []),
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      this.child = child;
      child.on('error', () => this.withoutCard(child));
      child.on('exit', () => this.withoutCard(child));
      child.stdout?.on('data', chunk => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        // The card of the computer, or (Cartes graphiques) the one measured.
        for (const line of lines) if ((card = cardLine(line))) this.add(card);
      });
    } catch {
      this.withoutCard(null);
    }
  }
  /** No card that `nvidia-smi` reads (or it stopped): the memory of the computer alone, a measure a second. */
  withoutCard(child) {
    if (child && this.child !== child) return;
    this.child = null;
    if (this.timer || !this.idle) return;
    this.timer = setInterval(() => this.add(null), 1000);
    this.timer.unref?.();
  }
  add(card) {
    const at = this.now();
    this.samples.push({ at, ramUsed: totalmem() - freemem(), ramTotal: totalmem(), who: this.who() || '', ...card });
    while (this.samples.length && this.samples[0].at < at - this.keepMs) this.samples.shift();
  }
  stop() {
    clearTimeout(this.idle);
    this.idle = null;
    clearInterval(this.timer);
    this.timer = null;
    const child = this.child;
    this.child = null;
    try {
      child?.kill();
    } catch {}
    this.samples = [];
  }
  /** The measures after `since` (ms), the page keeping what it had. */
  live(since = 0) {
    // (Cartes graphiques) The generation moved to another card: its measures start again there.
    if (this.running && this.wanted() !== this.measured) this.stop();
    this.touch();
    return { now: this.now(), samples: this.samples.filter(sample => sample.at > since) };
  }
  /** The card to measure now, or null. */
  wanted() {
    try {
      return this.card() ?? null;
    } catch {
      return null;
    }
  }
  /** (Cartes graphiques) The cards (readCards), read once: they do not come or go while the computer runs. */
  cards() {
    return (this.listed ??= this.readCards().catch(() => []));
  }
  /** A command whose output is read whole, or '' (absent, failed, too long). */
  read(file, args, timeout = 8000) {
    return new Promise(resolve => {
      try {
        this.execute(file, args, { timeout, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout)));
      } catch {
        resolve('');
      }
    });
  }
  /**
   * What the computer is: read once, then kept. The disk of the models (`disk`) changes with its folder: read again
   * past a minute.
   */
  async info({ disk = true } = {}) {
    this.fixed ??= this.readInfo().catch(() => null);
    const fixed = await this.fixed;
    if (!disk) return { ...fixed, disk: null };
    if (!this.room || this.now() - this.room.at > 60000) this.room = { at: this.now(), value: this.disk() };
    return { ...fixed, disk: await this.room.value };
  }
  /**
   * (Cartes graphiques) Every NVIDIA card, in the order of nvidia-smi (that of their slots): its name, its memory, the
   * version of its driver, and, for Paramètres › Application › Cartes graphiques, what tells it from another even
   * when they are the same model (its UUID, else its place on the bus) and its generation (compute capability). A
   * driver too old to know a field of the question answers nothing: asked again with the fields of before.
   */
  async readCards() {
    const format = '--format=csv,noheader,nounits';
    let fields = ['name', 'memory.total', 'driver_version', 'uuid', 'pci.bus_id', 'compute_cap'],
      smi = await this.read('nvidia-smi', ['--query-gpu=' + fields.join(','), format]);
    if (!smi.trim()) {
      fields = fields.slice(0, 3);
      smi = await this.read('nvidia-smi', ['--query-gpu=' + fields.join(','), format]);
    }
    return smi
      .split(/\r?\n/)
      .map(line => line.split(',').map(part => part.trim()))
      .filter(([name, memory]) => name && number(memory))
      .map(([name, memory, driver, uuid, bus, capability], index) => ({
        id: (/^GPU-[0-9a-f-]+$/i.test(uuid || '') && uuid) || (bus && /^[0-9a-f:.]+$/i.test(bus) ? 'pci:' + bus.toLowerCase() : 'index:' + index),
        name: name.replace(/^NVIDIA\s+(GeForce\s+)?/i, ''),
        memory: number(memory) * MEBI,
        driver: driver || '',
        computeCap: number(capability),
      }));
  }
  async readInfo() {
    const [cards, windows] = await Promise.all([
      this.cards(),
      this.platform === 'win32'
        ? this.read(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              '$m = Get-CimInstance Win32_PhysicalMemory | Select-Object -First 1 SMBIOSMemoryType,ConfiguredClockSpeed,Speed;' +
                ' $p = Get-CimInstance Win32_Processor | Select-Object -First 1 NumberOfCores,MaxClockSpeed;' +
                ' ConvertTo-Json -Compress @{ kind = $m.SMBIOSMemoryType; speed = $m.ConfiguredClockSpeed;' +
                ' rated = $m.Speed; cores = $p.NumberOfCores; clock = $p.MaxClockSpeed }',
            ],
            15000,
          )
        : '',
    ]);
    let found = {};
    try {
      found = JSON.parse(windows.trim() || '{}') ?? {};
    } catch {}
    const processors = cpus();
    return {
      // The first card, for the line of the engines and the box « Carte graphique » (as before the cards were listed).
      gpu: cards[0] ? { name: cards[0].name, memory: cards[0].memory, driver: cards[0].driver } : null,
      gpus: cards.map(({ id, name, memory, computeCap }) => ({ id, name, memory, computeCap })),
      ram: { total: totalmem(), kind: memoryKind(found.kind), speed: number(found.speed) || number(found.rated) || null },
      cpu: {
        name: (processors[0]?.model || '').replace(/\((R|TM)\)/g, '').replace(/\s+/g, ' ').trim(),
        cores: number(found.cores),
        threads: processors.length,
        ghz: (number(found.clock) || processors[0]?.speed || 0) / 1000 || null,
      },
    };
  }
  /** The disk of the models: its room left, and what the models take, counted for two seconds at most. */
  async disk() {
    const folder = this.modelsDir();
    if (!folder) return null;
    // A folder not made yet (nothing downloaded): the room of the disk it will be on.
    for (let place = folder; place; place = dirname(place)) {
      try {
        const room = await statfs(place);
        return { folder, free: Number(room.bavail) * Number(room.bsize), models: await this.weigh(folder, Date.now() + 2000) };
      } catch {
        if (dirname(place) === place) break;
      }
    }
    return null;
  }
  async weigh(folder, until) {
    let total = 0;
    const queue = [folder];
    while (queue.length) {
      if (Date.now() > until) return null;
      const here = queue.pop();
      let entries = [];
      try {
        entries = await readdir(here, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const path = join(here, entry.name);
        if (entry.isDirectory()) queue.push(path);
        else if (entry.isFile()) total += (await stat(path).catch(() => ({ size: 0 }))).size;
      }
    }
    return total;
  }
}
