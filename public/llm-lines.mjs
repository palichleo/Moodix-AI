/**
 * (0.6.656) What the lines of « Vos LLM » say (Paramètres › Moodix AI), apart from the page so that it is tested
 * alone: the mono line under the name of a LLM, its badge, and the pages of a list longer than its room.
 */

/** « 20,1 Go »: bytes as the rest of Moodix says them (1 Go = 1024³ bytes). */
export function gigabytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return (value / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Go';
  return Math.max(1, Math.round(value / 1024 ** 2)).toLocaleString('fr-FR') + ' Mo';
}

/** Under a local LLM: « 35 B (3 B actifs) · Q4_K_M · 20,1 Go », what its header says of it; its file else. */
export function localLine(item, facts) {
  const parts = [facts?.size, facts?.quant, facts?.bytes ? gigabytes(facts.bytes) : ''].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  return String(item?.modelPath || '')
    .split(/[\\/]/)
    .pop();
}

/**
 * LOCAL or CLOUD for a server at an address: LOCAL when it is this computer or the network of the house, as the
 * server decides it (lib/remote-models.mjs, nearbyHost, of which this is a copy).
 */
export function addressBadge(url) {
  let name = '';
  try {
    name = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return 'CLOUD';
  }
  let near;
  if (name === 'localhost' || name === '::1') near = true;
  else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name))
    near = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(
      name,
    );
  else if (name.includes(':')) near = /^(fe80:|f[cd][0-9a-f]{2}:)/.test(name);
  else near = !name.includes('.') || /\.(local|lan|home\.arpa|internal|localhost)$/.test(name);
  return near ? 'LOCAL' : 'CLOUD';
}

/** The three ways the computing of a LLM is said, `automatic` when Moodix places it itself (Qwen4, Inkling 2). */
export function computeNames(automatic) {
  return {
    999: automatic ? 'Carte graphique (automatique)' : 'Carte graphique · tout',
    0: 'Processeur',
    custom: 'Carte · couches choisies',
  };
}

/**
 * The page `page` (from 0) of `count` lines shown `size` at a time: { page, pages, from, to } (`to` excluded). A
 * page past the last is the last.
 */
export function listPage(count, size, page = 0) {
  const per = Math.max(1, Math.floor(size) || 1),
    pages = Math.max(1, Math.ceil(count / per)),
    at = Math.min(Math.max(0, Math.floor(page) || 0), pages - 1);
  return { page: at, pages, from: at * per, to: Math.min(count, (at + 1) * per) };
}

/** How many lines of `line` px hold in `room` px, the line of the pages (`foot` px) taken when they do not all. */
export function linesThatHold(count, room, line, foot) {
  if (!(line > 0) || !(room > 0)) return Math.max(1, count);
  if (count * line <= room) return Math.max(1, count);
  return Math.max(1, Math.floor((room - foot) / line));
}
