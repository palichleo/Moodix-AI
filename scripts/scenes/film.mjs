/** Étape 4 du Chat, un film : ses plans arrivent, se demandent, se créent, puis il se lit là. Sa bobine est une vraie, au serveur d'essai. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { auPetitChat, enCours, ouvrir } from './fil.mjs';
import { IMAGES, poser } from './prises.mjs';

const TITRE = 'Le gardien du phare',
  QUESTION = 'Fais un film de 30 secondes sur le gardien du phare.',
  MOTS = 'Je raconte la relève du soir, du crépuscule à la nuit.';
/** Ce qui se passe, sa durée, et la prise des scènes (prises.mjs) qui le montre une fois fait. */
const PLANS = [
  ['Le phare au crépuscule, la mer se retire', 8, 2],
  ['La nuit tombe, le faisceau commence à tourner', 6.04, 12],
  ['La lampe s’allume derrière la vitre', 5, 8],
  ['La main du gardien sur la rampe', 5, 10],
  ['Ce que voit le gardien : la mer, et le faisceau qui passe', 4, 11],
];
const APPEL = { id: 'appel-film', type: 'function', function: { name: 'make_film', arguments: JSON.stringify({ request: QUESTION }) } };
const lire = (a, chemin) =>
  a.js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
    return (await fetch(${JSON.stringify(chemin)}, { headers: { Authorization: 'Bearer ' + token } })).json(); })()`);

/** La bobine du film, ses `faits` premiers plans avec leur prise ; `combien` : ceux qui y sont déjà. */
async function garder(a, bobine, { combien = PLANS.length, faits = 0, prises = null } = {}) {
  let at = 0;
  const plans = PLANS.slice(0, combien).map(([prompt, secondes, numero], rang) => {
    const ici = { id: bobine.plans[rang], at, from: 0, to: secondes, frame: 'fill' };
    at = Math.round((at + secondes) * 1000) / 1000;
    return rang < faits
      ? { ...ici, kind: 'image', source: { conversationId: prises.conversation, runId: prises.ids[numero], output: 0 } }
      : { ...ici, kind: 'video', volume: 1, todo: { prompt } };
  });
  await a.poster('/api/montages/save', { project: 'inbox', montage: { schemaVersion: 1, id: bobine.id, name: TITRE, format: '16:9', width: 1344, height: 768, fps: 24, plans, sounds: [] } });
}
const nouvelle = () => ({ id: randomUUID(), plans: PLANS.map(() => randomUUID()) });
const dite = bobine => ({ projet: 'inbox', id: bobine.id, name: TITRE });

/** Une réponse qui écrit le film, plan après plan, comme le serveur la dit. `ecrit(rang)` : à chaque plan. */
async function sEcrit(a, { titre = TITRE, pas = 120 } = {}) {
  const bobine = nouvelle(),
    { id, vue, dire } = await enCours(a, [{ role: 'user', content: QUESTION }], { ms: 27_000, texte: MOTS, etapes: [{ genre: 'pense', ms: 5000, resume: '' }] }, { titre });
  await dire({ quoi: 'appel', demande: { kind: 'film', call: APPEL, request: QUESTION } });
  for (const [rang, [prompt, secondes]] of PLANS.entries()) {
    await garder(a, bobine, { combien: rang + 1 });
    await dire({ quoi: 'film-plan', appel: APPEL.id, bobine: dite(bobine), rang: rang + 1, plan: { id: bobine.plans[rang], prompt, secondes } });
    await a.pause(pas);
  }
  await a.pause(600);
  return { bobine, id, vue, dire };
}
/** La conversation, telle que le serveur la garde avec ce film. */
const messages = (bobine, ms) => [
  { role: 'user', content: QUESTION },
  { role: 'assistant', content: MOTS, tool_calls: [APPEL], etapes: [{ genre: 'pense', ms: 5000, resume: '' }], bilan: { ms, lus: 1327, ecrits: 32 } },
  { role: 'tool', tool_call_id: APPEL.id, content: JSON.stringify({ status: 'film_sent', request: QUESTION, bobine: { project: 'inbox', id: bobine.id, name: TITRE }, message: '' }) },
];
/** Puis sa demande : la réponse est gardée et finie, le film attend. */
async function demande(a, options) {
  const lu = await sEcrit(a, options),
    { bobine, id, vue, dire } = lu;
  await dire({ quoi: 'film-ecrit', appel: APPEL.id, bobine: dite(bobine), total: PLANS.length, complet: true, enFile: 0 });
  await a.attendre(`document.querySelector('#demandes .demande')`, 5000);
  await a.poster('/api/history/save', { id, messages: messages(bobine, 36_000), incomplete: false, projectId: 'inbox' });
  await a.remplacer('/api/tours?conversation=', { tour: null });
  await dire({ quoi: 'etat', etat: 'fini', tour: { ...vue, etat: 'fini', ms: 36_000, fin: { rendu: false, modeleAbsent: false, complet: true } } });
  await a.pause(1200);
  return lu;
}
/** La conversation gardée, avec ce film, rouverte. `prepare(prises)` : sa bobine, au serveur. */
async function relu(a, prepare, { ms = 552_000 } = {}) {
  await a.poster('/api/preferences', { saveHistory: true });
  await a.poster('/api/history/clear', { confirm: true });
  const prises = await poser(a),
    bobine = nouvelle();
  await garder(a, bobine, await prepare(prises));
  await a.poster('/api/history/save', {
    id: prises.conversation,
    messages: messages(bobine, ms),
    incomplete: false,
    projectId: 'inbox',
  });
  await a.poster('/api/history/rename', { id: prises.conversation, title: TITRE });
  return { bobine, prises, montrer: () => ouvrir(a, 2) };
}
const fini = a => relu(a, prises => ({ faits: PLANS.length, prises }));
/** Deux plans faits, le reste en route : la vue est celle du serveur, où un plan se crée (rien ne se crée ici). */
async function seCree(a, etats, travail) {
  const { bobine, montrer } = await relu(a, prises => ({ faits: 2, prises }), { ms: 37_000 }),
    vue = await lire(a, `/api/film?projet=inbox&id=${bobine.id}`);
  vue.plans.forEach((plan, rang) => Object.assign(plan, { prompt: PLANS[rang][0] }, etats[rang]));
  await a.remplacer('/api/film?', vue);
  await a.remplacer('/api/tools/job', { id: 'travail-3', state: 'generating', media: 'video', phase: 'creation', ...travail });
  await montrer();
  await a.attendre(`document.querySelectorAll('.film-plan').length === 5`, 6000);
}
const vignette = async nom => `data:image/webp;base64,${(await readFile(join(IMAGES, `p-${nom}.webp`))).toString('base64')}`;
const EN_ROUTE = [{}, {}, { etat: 'encours', travail: 'travail-3', file: 'l3' }, { etat: 'attend', file: 'l4' }, { etat: 'attend', file: 'l5' }];

export default {
  'r-film-ecrit': a => sEcrit(a),
  'c-film': a => demande(a),
  'r-film-garde': async a => {
    await demande(a);
    await a.js(`[...document.querySelectorAll('#demandes .bouton')].find(b => b.textContent === 'Refuser').click()`);
    await a.pause(500);
  },
  'r-film-cours': async a => {
    await seCree(a, EN_ROUTE, { fraction: 0.48, previewUrl: await vignette('lampe') });
    await a.pause(2600);
  },
  'r-film': async a => {
    const { montrer } = await fini(a);
    await montrer();
    await a.attendre(`document.querySelectorAll('.film-part').length === 5`, 6000);
    await a.pause(1200);
  },
  // Ce que la maquette ne montre pas.
  'film-rate': Object.assign(
    async a => {
      const erreur = 'La carte graphique n’a pas assez de mémoire pour 1344 × 768.';
      await seCree(a, [{}, {}, { etat: 'echec', file: 'l3', erreur, refaire: { mot: '1024 × 576', change: { width: 1024, height: 576 } } }, { etat: 'attend', file: 'l4' }, {}], { conversationId: 'ailleurs' });
      await a.survol('.film-bloc');
      await a.pause(1200);
    },
    { seule: true },
  ),
  'film-lu': Object.assign(
    async a => {
      const { montrer } = await fini(a);
      await montrer();
      await a.attendre(`document.querySelectorAll('.film-part').length === 5`, 6000);
      await a.survol('.film .creation-cadre');
      await a.clic('.film .take-player-play');
      await a.pause(9500);
    },
    { seule: true },
  ),
  // Le petit chat, par-dessus le Studio.
  'pc-film': Object.assign(
    async a => {
      await demande(a);
      await auPetitChat(a);
    },
    { seule: true },
  ),
  'pc-film-fini': Object.assign(
    async a => {
      const { montrer } = await fini(a);
      await montrer();
      await auPetitChat(a);
    },
    { seule: true },
  ),
};
