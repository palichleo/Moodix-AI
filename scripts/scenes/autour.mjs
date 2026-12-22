/** Autour (maquette, « Autour ») : ce qui vient à vous, hors d'un lieu. */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IMAGES, poser } from './prises.mjs';

/** La prise 13 de la maquette, ajoutée aux douze : elle arrive pendant que vous êtes dans les Archives. */
async function treizieme(a) {
  const conversation = randomUUID(),
    id = randomUUID(),
    ancien = join(a.donnees, 'ancien'),
    dossier = join(ancien, 'history', conversation, 'generated', id);
  await mkdir(dossier, { recursive: true });
  await copyFile(join(IMAGES, 'p-soir.webp'), join(a.donnees, 'output', 'image', 'p-13.webp'));
  await writeFile(join(dossier, 'manifest.json'), JSON.stringify({
    version: 1, mediaType: 'image', id, conversationId: conversation, provider: 'native', workflowId: 'verification',
    workflowName: 'Krea 2', prompt: 'La mer se retire au crépuscule, le phare s’allume.', parameters: { seed: 13, width: 1344, height: 768 },
    // (Faite après l’arrivée de la page rechargée.)
    createdAt: new Date(Date.now() + 60_000).toISOString(),
    outputs: [{ source: { filename: 'p-13.webp', subfolder: 'image', type: 'output' }, take: 13, width: 1344, height: 768 }],
  }));
  await a.poster('/api/essai/reprendre', { dossier: ancien });
  return conversation;
}

export default {
  'l-ping': async a => {
    await poser(a);
    const conversationId = await treizieme(a);
    // La page arrive comme si la prise 13 se créait encore : une ligne dans la file.
    await a.remplacer('/api/file', { pause: false, max: 20, elements: [{ id: 'treize', etat: 'encours', conversationId }] });
    await a.js('location.reload()');
    await a.pause(3000);
    await a.js("document.getElementById('library-open').click()");
    await a.attendre("document.querySelectorAll('#library-grid .library-tile').length > 8", 8000);
    await a.pause(1500);
    // La création finit : la file se vide, sa conversation se relit.
    await a.remplacer('/api/file', null);
    await a.poster('/api/file/vider', {});
    await a.attendre("document.querySelector('.annonce-bulle')?.hidden === false", 8000);
    await a.pause(600);
  },
};
