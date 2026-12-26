/**
 * Les programmes que l'agent laisse tourner (public/chat/programmes.mjs) : de vrais programmes, lancés par le serveur d'essai
 * comme le modèle les lancerait (`POST /api/essai/programme`). Ils s'arrêtent avec lui.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ACCORD, SUIVI, auPetitChat, enCours, finie, passage, pensee } from './fil.mjs';

const SITE = 'node site.mjs',
  VIDEOS = 'node videos.mjs vacances';
/** Une commande de plus de 300 signes. */
const LONGUE = `node muet.mjs ${Array.from({ length: 24 }, (_, i) => `--dossier-${i + 1}=x`).join(' ')}`;
const FICHIERS = {
  // Un vrai site, au premier port libre.
  'site.mjs': `import { createServer } from 'node:http';
const site = createServer((_, reponse) => reponse.end('Le site vitrine'));
site.listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + site.address().port + '/'));\n`,
  'videos.mjs': `let n = 60;
const suivante = () => console.log('vacances-' + String(++n).padStart(3, '0') + '.mp4, terminée');
suivante();
setInterval(suivante, 4000);\n`,
  'muet.mjs': `setInterval(() => {}, 1000);\n`,
};
let rang = 0;
const lancee = commande => ({
  appel: { id: `programme-${++rang}`, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: commande, background: true }) } },
  resultat: { role: 'tool', tool_call_id: `programme-${rang}`, content: 'Program 1 is running in the background.' },
  etape: { genre: 'commande', resume: commande, ms: 1400 },
});
const reponse = texte => ({ role: 'assistant', content: texte, etapes: [], bilan: { ms: 9000, lus: 910, ecrits: 63 } });
const CONVERSATION = [
  { role: 'user', content: 'Lance le site et laisse-le ouvert, je veux le montrer.' },
  ...passage('', [lancee(SITE)], { avant: [pensee('Le site est prêt, je le lance.', 2)] }),
  reponse('Votre site est ouvert. Il le reste jusqu’à ce que vous l’arrêtiez, ou que vous fermiez Axolithe.'),
];

/** La conversation ouverte, et ces programmes lancés dedans. */
async function programmes(a, commandes, messages = CONVERSATION) {
  const dossier = join(a.donnees, '..', 'site');
  await mkdir(dossier, { recursive: true });
  for (const [nom, texte] of Object.entries(FICHIERS)) await writeFile(join(dossier, nom), texte);
  await finie(a, messages, 'Le site vitrine');
  const conversationId = await a.js(`fetch('/api/bootstrap?brief=1').then(r => r.json()).then(({ token }) => fetch('/api/history', { headers: { Authorization: 'Bearer ' + token } })).then(r => r.json()).then(lu => lu.conversations[0].id)`);
  // L'un derrière l'autre, sans attendre sa réponse : le serveur regarde chacun cinq secondes.
  await Promise.all(commandes.map((commande, i) => a.pause(i * 300).then(() => a.poster('/api/essai/programme', { conversationId, dossier, commande }))));
  await a.attendre(`document.querySelectorAll('#programmes > .programme').length === ${commandes.length}`, 8000);
  await a.pause(1200);
  return conversationId;
}
/** Deux programmes en marche au-dessus de la saisie, dans la conversation `messages`. */
export const deuxProgrammes = (a, messages) => programmes(a, [SITE, VIDEOS], messages);
const HUIT = [SITE, LONGUE, VIDEOS, 'node muet.mjs', SITE, VIDEOS, 'node muet.mjs deux', VIDEOS];
/** « Fermer » des Paramètres, avec ces programmes en marche. */
const fermer = commandes => async a => {
  await programmes(a, commandes);
  await a.clic('#settings-open');
  await a.pause(900);
  await a.clic('#settings-tab-application');
  await a.pause(700);
  await a.clic('#shutdown-app');
  await a.attendre(`document.querySelector('dialog.question')`, 4000);
  await a.pause(500);
};

const scenes = {
  'prog-un': a => programmes(a, [SITE]),
  'prog-deux': async a => {
    await programmes(a, [SITE, VIDEOS]);
    await a.survol('#programmes > .programme:last-child .bouton-icone');
    await a.pause(900);
  },
  'prog-huit': a => programmes(a, HUIT),
  'prog-petit': async a => {
    await programmes(a, [SITE, VIDEOS]);
    await auPetitChat(a);
  },
  'prog-accord': a =>
    enCours(a, SUIVI, {
      ms: 38_000,
      etat: 'attente',
      etape: { genre: 'attend', pour: 'commande', resume: 'npx serve .', accord: true, ms: 2000 },
      attente: { ...ACCORD, qui: undefined, detail: 'npx serve .', continue: true },
    }),
  'prog-fermer': fermer([SITE]),
  'prog-fermer-deux': fermer([SITE, VIDEOS]),
};
for (const scene of Object.values(scenes)) scene.seule = true;
export default scenes;
