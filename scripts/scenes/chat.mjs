/** Étapes 3 à 5, le Chat : l'accueil, la saisie et ses menus, la conversation, le petit chat. */

const VIGNETTE = '/assets/matiere/metal.webp';
/** Une conversation gardée ; rend son identifiant. `incomplete` : son dernier message attend dans la saisie. */
export async function conversation(a, titre, messages, { incomplete = false } = {}) {
  const id = crypto.randomUUID();
  await a.poster('/api/history/save', { id, messages, incomplete, projectId: 'inbox' });
  await a.poster('/api/history/rename', { id, title: titre });
  return id;
}
export const recharger = async a => {
  await a.js(`location.reload()`);
  await a.pause(1200);
  await a.attendre(`document.querySelector('#chat-panel') && !document.documentElement.dataset.viewMove`, 12_000);
};
/** Trois conversations récentes, comme dans la maquette, et l'accueil devant elles. */
async function recentes(a) {
  await a.poster('/api/preferences', { saveHistory: true });
  for (const titre of ['Page d’accueil', 'Trois lumières', 'Le phare, de nuit'])
    await conversation(a, titre, [{ role: 'user', content: titre }, { role: 'assistant', content: 'Voilà.' }]);
  await recharger(a);
  await a.attendre(`document.querySelectorAll('.resume-item').length === 3`, 12_000);
  await a.js(`document.querySelectorAll('.resume-thumb').forEach((v, i) => { if (i === 2) return; const image = new Image(); image.className = 'resume-thumb'; image.src = ${JSON.stringify(VIGNETTE)}; v.replaceWith(image); })`);
}
const ecrire = (a, texte) =>
  a.js(`(() => { const p = document.getElementById('prompt'); p.value = ${JSON.stringify(texte)}; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
/** Le dossier du projet et ce qui y est toujours autorisé, comme le serveur les dit. */
const dossier = a =>
  a.remplacer('/api/agent?', {
    agent: true,
    workspace: { name: 'site-vitrine', path: 'F:\\Projets\\site-vitrine', exists: true },
    retenus: ['npm test', 'npm run build', 'git status'].map(commande => ({ genre: 'commande', commande })),
    avertis: [],
  });
/** La dictée comme si son modèle était là ; le micro est celui, factice, du navigateur. */
export async function dictee(a) {
  await a.remplacer('/api/dictation/', {});
  await a.remplacer('/api/dictation', { installed: true, engine: { state: 'stopped' }, settings: { language: 'fr', words: '' }, maxSeconds: 120 });
}
/** Une conversation courte ouverte dans le Chat. */
async function phare(a) {
  await a.poster('/api/preferences', { saveHistory: true });
  await conversation(a, 'Le phare, de nuit', [
    { role: 'user', content: 'Un phare isolé sur son rocher, de nuit, avec la lampe allumée.' },
    { role: 'assistant', content: 'La lampe est allumée et la brume se lève. Voulez-vous que je l’anime ?' },
  ]);
  await recharger(a);
  await a.attendre(`document.querySelector('.resume-item')`, 12_000);
  await a.clic('.resume-item');
  await a.attendre(`document.querySelectorAll('#messages > *').length >= 2`, 8_000);
}
async function petit(a) {
  await phare(a);
  await a.clic('#studio-open');
  await a.pause(1500);
  await a.clic('#agent-open');
  await a.attendre(`document.body.dataset.chat === 'open'`, 4_000);
}

export default {
  accueil: recentes,
  'e-texte': async a => {
    await recentes(a);
    await ecrire(a, 'Un phare isolé sur son rocher, de nuit, avec la lampe allumée et la brume qui se lève doucement sur la mer.');
  },
  fini: phare,
  studio: async a => {
    await phare(a);
    await a.clic('#studio-open');
    await a.pause(1500);
  },
  studio2: petit,
  'e-dicte': async a => {
    // (Avant le reste de la dictée : la première adresse trouvée répond.)
    await a.remplacer('/api/dictation/live', { kept: '', text: 'Un phare isolé sur son rocher, de nuit, avec la lampe allumée et la brume qui se lève doucement sur la mer.', taken: 0, wait: 500, next: {} });
    await dictee(a);
    await recentes(a);
    await a.clic('#dictate');
    await a.attendre(`document.querySelector('.dictee-mots')`, 8_000);
    await a.pause(5000);
    await a.js(`import('/vivant/vif.mjs').then(({ vif }) => document.querySelector('.dictee .voix').replaceWith(vif('voix', { p: 0.75 })))`);
  },
  'e-dicte2': async a => {
    await dictee(a);
    await recentes(a);
    await a.clic('#dictate');
    await a.attendre(`document.querySelector('.dictee .voix')`, 8_000);
    await a.pause(5600);
    // Une voix qui parle : le micro factice, lui, ne fait que biper.
    await a.js(`import('/vivant/vif.mjs').then(({ vif }) => document.querySelector('.dictee .voix').replaceWith(vif('voix', { p: 0.75 })))`);
  },
  'm-modele': async a => {
    await recentes(a);
    await a.clic('#model-choice');
    await a.pause(600);
  },
  'm-work': async a => {
    await dossier(a);
    await recentes(a);
    await a.clic('#workspace-choice');
    await a.pause(600);
  },
};
