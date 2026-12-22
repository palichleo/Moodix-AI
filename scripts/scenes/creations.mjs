/** Étape 4 du Chat, ses créations : ce que Moodix propose de créer, ce qui se crée, ce qu'il a rendu. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auPetitChat, enCours, ouvrir } from './fil.mjs';
import { IMAGES, poser } from './prises.mjs';

const PHARE = 'Fais-moi une image d’un phare, de nuit.',
  ANIME = 'Anime-la : le faisceau tourne, l’aurore ondule.',
  IMAGE = { media: 'image', largeur: 1344, hauteur: 768 },
  VIDEO = { media: 'video', largeur: 1344, hauteur: 768, secondes: 6.04 };

// ---------- ce que le serveur dit d'une création proposée
/** Un réglage : ses valeurs, la première choisie. */
const regle = (cle, ...mots) => ({ cle, mot: mots[0], liste: mots.length > 1 ? mots.map((mot, rang) => ({ mot, ...(rang ? { change: { [cle]: mot } } : { choisi: true }) })) : [] });
const FORMAT = regle('format', '16:9', '1:1', '9:16'),
  NOMBRE = regle('nombre', '× 1', '× 2', '× 3', '× 4'),
  REGLAGES = [regle('modele', 'Krea 2', 'MOSS Image'), FORMAT, regle('taille', '1344 × 768', '1920 × 1088'), NOMBRE];
const appelDe = (nom, args = {}) => ({ id: 'appel-creation', type: 'function', function: { name: nom, arguments: JSON.stringify(args) } });
const demande = (nom, cadre, choix, plus = {}) => ({
  requestId: 'demande-1',
  approvalToken: 'jeton-1',
  tool: nom,
  call: appelDe(nom, plus.args),
  workflowName: choix[0]?.mot ?? '',
  ...(cadre.media === 'image' ? {} : { mediaType: cadre.media }),
  cadre,
  choix,
  autoAllow: false,
  ...plus,
});

// ---------- la page au bon endroit
/** La réponse a écrit `mots`, puis propose `sienne`. */
async function propose(a, question, mots, sienne, { titre = 'Le phare', avant = [] } = {}) {
  const { id, vue, dire } = await enCours(a, [...avant, { role: 'user', content: question }], { ms: 5000, texte: mots, etapes: [{ genre: 'pense', ms: 4000, resume: '' }] }, { titre });
  await dire({ quoi: 'proposition', demande: sienne });
  await dire({ quoi: 'etat', etat: 'attente', tour: { ...vue, etat: 'attente', attente: sienne, etape: { genre: 'attend', pour: 'cree', resume: sienne.workflowName, reponse: true, ms: 1000 } } });
  await a.pause(1100);
  return { id, vue, dire };
}
/** Une création partie seule, où elle en est (`travail`, comme `tools/job` le dit). */
async function seCree(a, question, mots, sienne, travail, options) {
  const { id, vue, dire } = await propose(a, question, mots, { ...sienne, autoAllow: true }, options);
  await a.remplacer('/api/tools/job', { id: 'travail-1', state: 'generating', conversationId: id, callId: sienne.call.id, media: sienne.cadre.media, proposal: sienne, progress: 'Génération · 4/8', elapsed: { ms: 9000, running: true }, ...travail });
  await dire({ quoi: 'etat', etat: 'effet', tour: { ...vue, etat: 'effet', creation: sienne, etape: { genre: 'genere', pour: 'cree', resume: sienne.workflowName, ms: 9000 } } });
  await a.pause(2600);
}
/** La conversation des prises de la maquette, avec ces messages, ouverte. `messages(ids)` : `ids`, numéro → identifiant. */
async function relue(a, titre, messages) {
  await a.poster('/api/preferences', { saveHistory: true });
  await a.poster('/api/history/clear', { confirm: true });
  const { conversation, ids } = await poser(a);
  await a.poster('/api/history/save', { id: conversation, messages: messages(ids), incomplete: false, projectId: 'inbox' });
  await a.poster('/api/history/rename', { id: conversation, title: titre });
  await ouvrir(a, 2);
  await a.pause(1200);
  return { conversation, ids };
}
/** Une réponse finie qui a créé : `resultat`, ce que la conversation en garde. */
const reponse = (question, mots, nom, resultat, { ms = 39_000, args = {}, plus = {} } = {}) => [
  { role: 'user', content: question },
  { role: 'assistant', content: mots, tool_calls: [appelDe(nom, args)], etapes: [{ genre: 'pense', ms: 4000, resume: '' }], bilan: { ms } },
  { role: 'tool', tool_call_id: 'appel-creation', content: JSON.stringify(resultat), ...plus },
];
const faite = (id, media, parametres = {}) => ({ status: 'success', run_id: id, ...(media === 'image' ? {} : { media_type: media }), parameters: parametres });
const TAILLE = { width: 1344, height: 768 };
/** Une image de la maquette. */
const vignette = async nom => `data:image/webp;base64,${(await readFile(join(IMAGES, `p-${nom}.webp`))).toString('base64')}`;

const SERIE = { prompt: 'Le même phare, le soir', series: ['Le même phare, dans la brume', 'Le même phare, de jour'] };
const TROIS = 'Trois lumières pour le même phare.';
const video = a => demande('create_video', VIDEO, [regle('modele', 'LTX 2.5', 'Wan 2.2'), FORMAT, regle('duree', '06.04 s', '03.04 s', '10.04 s'), regle('son', 'Avec le son', 'Sans le son'), NOMBRE]);

export default {
  'c-image': a => propose(a, PHARE, 'Un phare isolé, lampe allumée, sous une aurore.', demande('create_image', IMAGE, REGLAGES)),
  'c-serie': a =>
    propose(a, 'Fais trois versions du phare.', 'Trois lumières pour le même phare : le soir, dans la brume, de jour.', demande('create_image', IMAGE, REGLAGES.slice(0, 3), { args: SERIE, series: { id: 'serie', index: 1, total: 3 } })),
  'c-video': async a => {
    const image = await vignette('nuit');
    await propose(a, ANIME, 'Un plan fixe de six secondes : le faisceau tourne, l’aurore ondule, la mer reste calme.', { ...video(a), cadre: { ...VIDEO, image } });
  },
  'c-son': a => propose(a, 'Ajoute le bruit du ressac.', 'Un ressac régulier, avec un peu de vent.', demande('create_audio', { media: 'audio', secondes: 8 }, [regle('modele', 'MOSS-SoundEffect v2', 'ACE-Step 1.5'), regle('duree', '08.00 s', '04.00 s', '16.00 s')])),
  'c-objet': a => propose(a, 'Fais l’hélice du bateau en 3D.', 'Une hélice à trois pales, en titane anodisé.', demande('create_object', { media: 'object' }, [regle('modele', 'TRELLIS', 'TRELLIS.2'), regle('finesse', 'Finesse normale', 'Finesse légère', 'Finesse fine')])),
  'c-cloud': a =>
    propose(a, 'La même vidéo, en plus fin, avec un modèle cloud.', 'Le même plan, envoyé à un modèle en ligne.', {
      ...demande('create_video', { media: 'video', format: '16:9', secondes: 6 }, [regle('modele', 'Modèle cloud'), regle('format', '16:9', '1:1'), regle('duree', '06.00 s', '10.00 s')]),
      cloud: { accountName: 'OpenRouter', priceLabel: '0,42 $', price: 0.42, limits: ['L’image de début est envoyée.'], agreement: { token: 'accord', usd: 0.42 } },
    }),
  'r-charge': a => seCree(a, PHARE, 'Un phare isolé, lampe allumée, sous une aurore.', demande('create_image', IMAGE, REGLAGES), { phase: 'chargement', fraction: null, progress: 'Chargement du modèle…' }),
  'r-encours': async a => {
    const previewUrl = await vignette('nuit');
    await seCree(a, PHARE, 'Un phare isolé, lampe allumée, sous une aurore.', demande('create_image', IMAGE, REGLAGES), { phase: 'creation', fraction: 0.43, previewUrl });
  },
  'r-video-cours': async a => {
    const previewUrl = await vignette('nuit');
    await seCree(a, ANIME, 'Un plan fixe de six secondes : le faisceau tourne, l’aurore ondule.', video(a), { phase: 'creation', fraction: 0.43, previewUrl });
  },
  'r-son-cours': a => seCree(a, 'Ajoute le bruit du ressac.', 'Un ressac régulier, avec un peu de vent.', demande('create_audio', { media: 'audio', secondes: 8 }, [regle('modele', 'MOSS-SoundEffect v2')]), { phase: 'creation', fraction: 0.43 }),
  'r-image': a => relue(a, 'Le phare', ids => reponse(PHARE, 'Un phare isolé, lampe allumée, sous une aurore.', 'create_image', faite(ids[1], 'image', TAILLE))),
  'r-serie': a =>
    relue(a, 'Le phare', ids =>
      reponse('Fais trois versions du phare.', TROIS, 'create_image', { status: 'success', made: 3, asked: 3, parameters: TAILLE, images: [2, 3, 4].map(n => ({ status: 'success', run_id: ids[n] })) }, { args: SERIE, ms: 86_000 }),
    ),
  'r-video': a => relue(a, 'Le phare', ids => reponse(ANIME, 'Un plan fixe de six secondes : le faisceau tourne, l’aurore ondule.', 'create_video', faite(ids[5], 'video', TAILLE), { ms: 124_000 })),
  'r-son': a => relue(a, 'Le ressac', ids => reponse('Ajoute le bruit du ressac.', 'Un ressac régulier, avec un peu de vent.', 'create_audio', faite(ids[6], 'audio'), { ms: 34_000 })),
  'r-objet': a => relue(a, 'Hélice', ids => reponse('Fais l’hélice du bateau en 3D.', 'Une hélice à trois pales, en titane anodisé. Faites-la tourner à la souris.', 'create_object', faite(ids[9], 'object'), { ms: 58_000 })),
  'r-echec': a =>
    relue(a, 'En très grand', () =>
      reponse('Fais la même image en très grand.', 'Le même phare, en 2688 × 1536.', 'create_image', { status: 'error', message: 'La carte graphique n’a pas assez de mémoire pour 2688 × 1536.', parameters: { width: 2688, height: 1536 } }, {
        ms: 28_000,
        plus: { refaire: { mot: '1344 × 768', change: TAILLE } },
      }),
    ),
  'r-arret': a => relue(a, 'Sous la neige', () => reponse('Encore une, sous la neige.', 'Le phare sous une neige fine.', 'create_image', { status: 'cancelled', message: 'Arrêtée.' }, { ms: 11_000, plus: { part: 0.42 } })),
  'r-refus': a => relue(a, 'Sous la neige', () => reponse('Encore une, sous la neige.', 'Le phare sous une neige fine.', 'create_image', { status: 'denied', cancelled: 'card', message: 'Refusée.' }, { ms: 8000 })),
  'r-cite': a =>
    relue(a, 'Le phare', () => [
      { role: 'user', content: 'Compare les prises 1, 2 et 4.' },
      { role: 'assistant', content: 'La prise 1 et la prise 2 ont la même lumière froide. La prise 4 est plus plate. Je partirais de la prise 2.', etapes: [{ genre: 'pense', ms: 5000, resume: '' }], bilan: { ms: 21_000 } },
    ]),
  // Derrière celle d'une autre conversation.
  'x-gpu': async a => {
    const { id, vue, dire } = await propose(a, PHARE, 'Un phare isolé, lampe allumée, sous une aurore.', { ...demande('create_image', IMAGE, REGLAGES), autoAllow: true });
    await a.remplacer('/api/tools/job', { id: 'autre', state: 'generating', conversationId: 'ailleurs', callId: 'autre', media: 'video', fraction: 0.4 });
    await a.remplacer('/api/file', { pause: false, max: 20, elements: [{ id: 'file-1', etat: 'attend', conversationId: id, callId: 'appel-creation', media: 'image' }] });
    await dire({ quoi: 'etat', etat: 'attente', tour: { ...vue, etat: 'attente', etape: { genre: 'attend', resume: 'la fin de la création', ms: 3000 } } });
    await a.pause(2500);
  },
  // Le petit chat, par-dessus le Studio.
  'pc-demande': async a => {
    await propose(a, ANIME, 'Un plan fixe de six secondes : le faisceau tourne, l’aurore ondule, la mer reste calme.', video(a));
    await auPetitChat(a);
  },
};
