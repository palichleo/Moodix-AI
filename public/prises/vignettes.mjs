/** Les vignettes qui manquent aux tuiles à l’écran, faites à partir des fichiers, deux à la fois. */
import { healThumbnail } from '../thumbnails.mjs';
import { filmStrip, completeStrip } from '../reel-pictures.mjs';
import { MAKING, outputOf } from './rangees.mjs';

export function setupVignettes(a) {
  // (0.6.598) --------------------------------------------------- the thumbnails the sheet lacks
  // Those of the tiles on screen or nearly (half a screen above and under it), seen by an IntersectionObserver, made
  // from their file (thumbnail), MAKING at a time; a tile that leaves before its turn is no longer waited for. A
  // thumbnail found black (healThumbnail) waits its turn the same way.
  const queue = [],
    working = new Set();
  a.watching = null;
  function watcher() {
    if (a.watching || !globalThis.IntersectionObserver) return a.watching;
    a.watching = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const kept = a.owners.get(entry.target);
          if (!kept) continue;
          kept.near = entry.isIntersecting;
          if (entry.isIntersecting) want(kept, 'make');
          else unwant(kept);
        }
      },
      { root: a.scroller(), rootMargin: '50% 0px' },
    );
    return a.watching;
  }
  function want(kept, job) {
    if (job === 'make' && !kept.lacks) return;
    if (working.has(kept) || queue.some(item => item.kept === kept)) return;
    queue.push({ kept, job });
    pump();
  }
  function unwant(kept) {
    const at = queue.findIndex(item => item.kept === kept);
    if (at >= 0) queue.splice(at, 1);
  }
  function pump() {
    while (working.size < MAKING && queue.length) {
      const { kept, job } = queue.shift();
      working.add(kept);
      void make(kept, job)
        .catch(() => {})
        .finally(() => {
          working.delete(kept);
          pump();
        });
    }
  }
  async function make(kept, job) {
    // (0.6.622) A sound: its wave, read by the server from its file.
    if (kept.media === 'audio') return a.readWave(kept);
    if (kept.records) {
      // Même file d'attente et même limite de décodage que les vignettes des prises.
      const urls = await completeStrip(kept.records, (record, index) => a.thumbnail(a.api, record, index));
      kept.pick.replaceChildren(filmStrip(a.node, 'library-reel', urls));
      kept.lacks = urls.length < kept.records.length;
      if (!kept.lacks) a.watching?.unobserve(kept.card);
      return;
    }
    const record = kept.record,
      at = record.outputIndex ?? 0;
    if (job === 'heal') {
      await healThumbnail(a.api, record, at, kept.picture);
      kept.src = outputOf(record).thumbUrl ?? kept.src;
      return a.tint(kept, outputOf(record).colors);
    }
    const url = await a.thumbnail(a.api, record, at);
    if (!url) return;
    a.watching?.unobserve(kept.card);
    a.tint(kept, outputOf(record).colors);
    a.show(kept, url);
  }
  // The page shown again: the thumbnails of the tiles on screen, which a hidden page could not make.
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const kept of a.inPage.values()) if (kept.near && kept.lacks) want(kept, 'make');
  });

  Object.assign(a, { watcher, want, unwant });
}
