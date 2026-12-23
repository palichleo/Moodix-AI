/**
 * (0.6.663) « Votre ordinateur · en direct », in Paramètres › Application › Ordinateur et moteurs (parametres-refonte-
 * maquette.md, planche « Systeme »): four boxes (the card, the memory, the processor, the disk of the models), three
 * curves on the last five minutes (the memory of the card with its limit, its load with its watts and temperature,
 * the memory), and under the first a band that says who held the card: Moodix AI, a creation or the dictation.
 * (0.6.802) The legend under the curves left (Léo, 05/12): what the colours of the band mean is said by the bubble
 * of that curve, a line a holder with its colour (help-tips.mjs, data-tip-lines « who-ai », « who-creation »…).
 *
 * Asked only while the sub-page is open (`open`, `close`): the server measures while it is asked (moodix-machine/direct.rs)
 * and stops fifteen seconds after the last question. What it cannot read is not shown: without a card NVIDIA, the
 * curves of the card and its band are left out, and its box says so.
 */
const WINDOW = 5 * 60000;
const GIGA = 1024 ** 3;
const SVG = 'http://www.w3.org/2000/svg';
/** « 9,8 », « 12 »: gigabytes with one decimal under ten, none above. */
export const gigabytes = bytes => {
  const value = bytes / GIGA;
  return value.toLocaleString('fr-FR', { maximumFractionDigits: value < 10 ? 1 : 0 });
};
/** « 32 Go », « 1,2 To ». */
export const size = bytes =>
  bytes >= 1024 * GIGA
    ? (bytes / 1024 / GIGA).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' To'
    : gigabytes(bytes) + ' Go';
/** Who held the card, in the words of the band. */
export const HOLDERS = { ai: 'Moodix AI', creation: 'Une création', dictation: 'La dictée' };

/** The points of a curve: x the time in the five minutes, y the share of `top` (0 at the bottom). */
export function curve(samples, value, top, now, width = 300, height = 100) {
  return samples
    .filter(sample => Number.isFinite(value(sample)) && top > 0)
    .map(sample => {
      const x = Math.max(0, Math.min(width, ((sample.at - (now - WINDOW)) / WINDOW) * width)),
        y = height - Math.max(0, Math.min(1, value(sample) / top)) * height;
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
}
/** The band of who held the card: its pieces (start and width in %, who), the same holder joined. */
export function band(samples, now) {
  const pieces = [];
  for (const [index, sample] of samples.entries()) {
    const next = samples[index + 1]?.at ?? now,
      start = Math.max(0, (sample.at - (now - WINDOW)) / WINDOW),
      end = Math.max(0, Math.min(1, (next - (now - WINDOW)) / WINDOW));
    if (!sample.who || end <= start) continue;
    const last = pieces.at(-1);
    if (last && last.who === sample.who && Math.abs(last.end - start) < 0.02) last.end = end;
    else pieces.push({ who: sample.who, start, end });
  }
  return pieces.map(({ who, start, end }) => ({ who, left: start * 100, width: (end - start) * 100 }));
}

export function setupComputerLive({ $, node, api, every = 2000 }) {
  let samples = [],
    since = 0,
    timer = null,
    open = false,
    info = null;
  const doc = globalThis.document;

  function svg(tag, attributes = {}) {
    const element = doc.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    return element;
  }
  /** A curve in its frame: the line, the area under it, and a dashed limit at the top when asked. */
  function draw(frame, points, { limit = false } = {}) {
    if (!frame || !doc?.createElementNS) return;
    const box = svg('svg', { viewBox: '0 0 300 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    if (limit) box.append(svg('line', { x1: 0, y1: 1, x2: 300, y2: 1, class: 'live-limit' }));
    if (points.length) {
      const line = points.map(([x, y]) => `${x},${y}`).join(' ');
      box.append(
        svg('polygon', { points: `${points[0][0]},100 ${line} ${points.at(-1)[0]},100`, class: 'live-area' }),
        svg('polyline', { points: line, class: 'live-line' }),
      );
    }
    frame.replaceChildren(box);
  }
  let drawn = '';
  /** Ce que sait l'ordinateur, dans la bulle des courbes : la carte et son pilote, la mémoire, le processeur, le disque. */
  function showInfo() {
    if (!info) return;
    const { gpu, ram, cpu, disk } = info,
      tip = (id, lines) => {
        const frame = $(id);
        if (frame?.dataset) frame.dataset.tip = lines.filter(Boolean).join('\n');
      };
    tip('live-load-card', [
      drawn,
      gpu ? [gpu.name, size(gpu.memory), gpu.driver && 'pilote ' + gpu.driver].filter(Boolean).join(' · ') : 'Les créations demandent une carte NVIDIA',
    ]);
    tip('live-ram-card', [
      [size(ram.total), ram.kind, ram.speed && ram.speed.toLocaleString('fr-FR') + ' MHz'].filter(Boolean).join(' · '),
      [cpu.name || 'Processeur', cpu.cores ? cpu.cores + ' cœurs' : cpu.threads + ' fils', cpu.ghz && cpu.ghz.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' GHz']
        .filter(Boolean)
        .join(' · '),
      disk
        ? [size(disk.free) + ' libres', /^[A-Za-z]:/.test(disk.folder) ? disk.folder.slice(0, 2) : '', disk.models !== null ? size(disk.models) + ' de modèles' : ''].filter(Boolean).join(' · ')
        : 'Dossier des modèles introuvable',
    ]);
    // Sans carte NVIDIA, ses courbes et sa bande ne se montrent pas : rien n'est lu pour elles.
    $('live-graphs').dataset.card = String(Boolean(gpu));
  }
  function render() {
    const now = samples.at(-1)?.at ?? Date.now(),
      last = samples.at(-1);
    const card = samples.filter(sample => Number.isFinite(sample.vramUsed));
    draw($('live-vram'), curve(card, sample => sample.vramUsed, card.at(-1)?.vramTotal ?? 0, now), { limit: true });
    draw($('live-load'), curve(card, sample => sample.load, 100, now));
    draw($('live-ramline'), curve(samples, sample => sample.ramUsed, last?.ramTotal ?? 0, now));
    const at = card.at(-1);
    $('live-vram-value').textContent = at ? `${gigabytes(at.vramUsed)} / ${gigabytes(at.vramTotal)} Go` : '';
    // La charge en gros ; les watts et la température, qui ne tiennent pas à côté du titre, dans la bulle.
    $('live-load-value').textContent = at && at.load !== null ? at.load + ' %' : '';
    drawn = at
      ? [at.watts !== null && Math.round(at.watts) + ' W', at.temperature !== null && Math.round(at.temperature) + ' °C'].filter(Boolean).join(' · ')
      : '';
    showInfo();
    $('live-mem-value').textContent = last ? `${gigabytes(last.ramUsed)} / ${gigabytes(last.ramTotal)} Go` : '';
    const pieces = band(card, now);
    $('live-band').replaceChildren(
      ...pieces.map(piece => {
        const span = node('span', 'live-band-piece');
        span.dataset.who = piece.who;
        span.style.left = piece.left + '%';
        span.style.width = piece.width + '%';
        return span;
      }),
    );
    // (0.6.802) The bubble of the curve says the holders: Moodix AI and a creation always, the dictation when it
    // was seen in these five minutes.
    const seen = new Set(pieces.map(piece => piece.who)),
      holders = Object.keys(HOLDERS).filter(who => who !== 'dictation' || seen.has(who)),
      graph = $('live-card');
    if (graph?.dataset) {
      graph.dataset.tip = ['Sous la courbe, qui tenait la carte', ...holders.map(who => HOLDERS[who])].join('\n');
      graph.dataset.tipLines = ['plain', ...holders.map(who => 'who-' + who)].join(' ');
    }
  }
  async function ask() {
    if (!open) return;
    try {
      const answer = await (await api('system/live?since=' + since)).json();
      if (!open) return;
      samples = [...samples, ...answer.samples].filter(sample => sample.at > answer.now - WINDOW);
      since = samples.at(-1)?.at ?? since;
      render();
    } catch {
      /* Asked again at the next turn. */
    }
  }
  return {
    async open() {
      if (open) return;
      open = true;
      samples = [];
      since = 0;
      render();
      void ask();
      timer = setInterval(() => void ask(), every);
      try {
        info = await (await api('system')).json();
        if (open) showInfo();
      } catch {
        /* The boxes stay as they are. */
      }
    },
    close() {
      open = false;
      clearInterval(timer);
      timer = null;
      samples = [];
    },
    get running() {
      return open;
    },
  };
}
