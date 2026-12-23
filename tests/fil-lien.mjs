/** Le fil dit quand le serveur ne répond plus, puis quand il répond de nouveau : une fois chacun. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setupFil } from '../public/fil.mjs';

test('le serveur parti puis revenu se dit une fois chacun', async () => {
  const dits = [],
    avant = globalThis.fetch;
  let demandes = 0,
    fil;
  globalThis.fetch = async () => {
    demandes++;
    if (demandes > 1 && demandes < 5) throw new TypeError('Failed to fetch');
    return new Response(new ReadableStream({ start: flux => flux.close() }));
  };
  try {
    await new Promise(fini => {
      fil = setupFil({
        cle: () => 'k',
        attente: () => new Promise(ok => setTimeout(ok, 1)),
        onLien: la => dits.push(la) === 2 && fini(),
      });
    });
    assert.deepEqual(dits, [false, true]);
  } finally {
    fil.arreter();
    globalThis.fetch = avant;
  }
});
