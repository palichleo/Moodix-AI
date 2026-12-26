/** Une bobine n'est à aucun projet : deux projets, leurs prises, et des bobines qui en mêlent. */
import { randomUUID } from 'node:crypto';
import { poser } from './prises.mjs';

const seconde = 1000;
/** « Le phare » et « Le renard », douze prises chacun, et trois bobines ; la page rouverte sur `ici`, dans le Studio. */
async function deuxProjets(a, { melee = true } = {}) {
  const projets = {};
  for (const nom of ['Le renard', 'Le phare']) {
    const { conversation, ids } = await poser(a),
      { project } = await a.poster('/api/projects/save', { name: nom });
    await a.poster('/api/projects/move', { id: conversation, projectId: project.id });
    await a.poster('/api/history/rename', { id: conversation, title: nom + ', la conversation' });
    const source = numero => ({ conversationId: conversation, runId: ids[numero], output: 0 });
    projets[nom] = { id: project.id, conversation, source };
  }
  const phare = projets['Le phare'],
    renard = projets['Le renard'],
    plan = (source, kind, to, plus = {}) => ({ id: randomUUID(), source, kind, ...(kind === 'video' ? { from: 0 } : {}), to, ...plus }),
    bobine = async (name, plans, sounds = []) => {
      const montage = { schemaVersion: 1, id: randomUUID(), name, format: '16:9', width: 1344, height: 768, fps: 24, plans, sounds };
      await a.poster('/api/montages/save', { montage });
      await a.pause(30);
      return montage;
    };
  await bobine('La forêt', [plan(renard.source(2), 'image', 4), plan(renard.source(8), 'image', 3)]);
  await bobine('La relève', [plan(phare.source(4), 'image', 4)]);
  const ailleurs = melee ? renard : phare;
  await bobine('Le gardien du phare', [
    plan(phare.source(2), 'image', 6),
    plan(phare.source(5), 'video', 1.4),
    plan(ailleurs.source(12), 'image', 5),
    { id: randomUUID(), kind: 'video', from: 0, to: 5, todo: { prompt: 'La lampe s’allume derrière la vitre' }, photos: { start: ailleurs.source(8) } },
    plan(phare.source(11), 'image', 4),
  ], [{ id: randomUUID(), source: ailleurs.source(6), track: 'effects', at: 0, from: 0, to: 8, volume: 1 }]);
  const catalogue = await a.poster('/api/essai/studio', {}),
    lu = await a.js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
    return (await fetch('/api/studio', { headers: { Authorization: 'Bearer ' + token } })).json(); })()`);
  await a.remplacer('/api/studio', { ...lu, ...catalogue, engine: { state: 'ready' }, enabled: true });
  return projets;
}
async function ouvrir(a, projet) {
  await a.js(`void setTimeout(() => location.reload(), 0)`);
  await a.pause(1.5 * seconde);
  await a.attendre(`document.body?.dataset.view && document.documentElement.dataset.fond`, 15 * seconde);
  await a.clic('#thread-pill');
  await a.pause(600);
  await a.js(`[...document.querySelectorAll('button, [role="button"]')].filter(e => e.checkVisibility() && e.textContent.includes('${projet.nom}, la conversation')).at(-1).click()`);
  await a.pause(seconde);
  await a.js(`document.getElementById('studio-open').click()`);
  await a.attendre(`document.querySelector('#studio-kinds .kind-tab[aria-label="Vidéo"]')`);
  await a.js(`document.querySelector('#studio-kinds .kind-tab[aria-label="Vidéo"]').click()`);
  await a.pause(1.5 * seconde);
}
const scenes = {
  'bobines-la-bobine': async a => {
    const projets = await deuxProjets(a);
    await ouvrir(a, { ...projets['Le phare'], nom: 'Le phare' });
  },
  'bobines-une-prise-d-ailleurs': async a => {
    await scenes['bobines-la-bobine'](a);
    await a.js(`document.querySelectorAll('#bobine-view .montage-piece')[2].click()`);
    await a.pause(900);
  },
  'bobines-le-filtre': async a => {
    await scenes['bobines-la-bobine'](a);
    await a.clic('.montage-projets');
    await a.pause(600);
  },
  'bobines-tous-les-projets': async a => {
    await scenes['bobines-le-filtre'](a);
    await a.js(`[...document.querySelectorAll('.filtre-projets button, .filtre-projets [role="button"]')].filter(e => e.textContent.includes('Le renard')).at(0).click()`);
    await a.pause(1200);
    await a.touche('Escape');
    await a.pause(400);
  },
  'bobines-la-liste': async a => {
    await scenes['bobines-la-bobine'](a);
    await a.clic('#bobine-view .bobine-titre');
    await a.pause(600);
  },
};
for (const scene of Object.values(scenes)) scene.seule = true;
export default scenes;
