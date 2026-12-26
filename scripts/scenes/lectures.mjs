/**
 * La même question posée à chaque fichier (public/chat/lectures.mjs) : son bloc dans chacun de ses états, à 11, 378 et 4 000
 * fichiers, dans le grand et le petit chat, et l'accord d'envoyer des fichiers à un modèle en ligne. La page est la vraie ; ce que
 * le serveur dirait de la lecture est imité (`GET /api/lectures`). Les fichiers et les montants sont inventés.
 */
import { auPetitChat, enCours, finie } from './fil.mjs';

const TITRE = 'Mes factures',
  bilan = (ms, plus = {}) => ({ ms, lus: 905, ecrits: 62, ...plus }),
  dit = (content, ms = 4000) => ({ role: 'assistant', content, etapes: [], bilan: bilan(ms) });
/** Une demande, et l'appel qui la fait lire. */
const demande = total => [
  { role: 'user', content: 'Trie ces factures par fournisseur et donne-moi le total de l’année.' },
  { role: 'assistant', content: '', tool_calls: [{ id: 'lecture-1', type: 'function', function: { name: 'ask_each_file', arguments: JSON.stringify({ files: ['Factures'], question: 'Fournisseur et total TTC', columns: ['fournisseur', 'total'] }) } }], etapes: [] },
  { role: 'tool', tool_call_id: 'lecture-1', content: `Reading 1 has started: ${total} files, in the background.` },
];
const JE_LIS = total => dit(`Je lis vos ${total.toLocaleString('fr-FR')} factures. Vous pouvez continuer à me parler. Il y a aussi 34 photos dans ce dossier, que je ne sais pas encore lire.`, 6000),
  ENTRE_TEMPS = [{ role: 'user', content: 'Pendant ce temps, écris un mot à mon comptable pour lui dire que tout arrive ce soir.' }, dit('Bonjour, je vous envoie ce soir toutes mes factures de l’année, triées par fournisseur, avec le total. Bonne journée.')],
  AVIS = { role: 'user', internal: true, suite: true, content: '<axolithe_reading number="1">\nThe reading is over: 378 of 412 files were read.\n</axolithe_reading>' },
  TOTAL = dit('Le total de l’année est de **46 951,85 €**, pour 378 factures et 16 fournisseurs. J’ai rouvert 5 factures où un montant n’était pas écrit tel quel : ils tombent juste. Il manque les 34 photos.', 41_000);

/** La vue du serveur : `faits` fichiers lus sur `total`, ceux des rangs `doutes` à revoir, `rates` illisibles. */
export function vueDe(total, faits, { doutes = [23, 61, 88, 140], rates = [102], ...plus } = {}) {
  const etats = Array.from({ length: total }, (_, rang) => (rang >= faits ? '.' : doutes.includes(rang) ? '?' : rates.includes(rang) ? 'x' : 'o')).join('');
  return { numero: 1, etat: 'en-cours', raison: '', attend: '', dossier: 'Factures', total, faits, ecartes: 34, etats, ms: 412_000, resteMs: 368_000, ...plus };
}
/** La conversation ouverte ; `/api/lectures` y répond `vue`. */
async function montrer(a, vue, suite = ENTRE_TEMPS) {
  await a.poster('/api/preferences', { saveHistory: true });
  // (La conversation de la vue n'est connue qu'une fois écrite : la page la relit alors.)
  await finie(a, [...demande(vue.total), JE_LIS(vue.total), ...suite], TITRE);
  const conversation = await a.js(`fetch('/api/bootstrap?brief=1').then(r => r.json()).then(({ token }) => fetch('/api/history', { headers: { Authorization: 'Bearer ' + token } })).then(r => r.json()).then(lu => lu.conversations[0].id)`);
  await a.remplacer('/api/lectures?conversation=', { lectures: [{ conversation, ...vue }] });
  await a.clic('.onglet-plus, [aria-label^="Nouvelle conversation"]');
  await a.attendre(`document.querySelector('.resume-item')?.checkVisibility()`, 8000);
  await a.clic('.resume-item');
  await a.attendre(`document.querySelector('.lecture')?.dataset.etat === ${JSON.stringify(vue.etat)}`, 8000);
  await a.souris(8, 400);
  await a.pause(600);
  return conversation;
}
const bloc = (vue, suite) => a => montrer(a, vue, suite),
  petit = (vue, suite = []) => async a => {
    await montrer(a, vue, suite);
    await auPetitChat(a);
  },
  FINIE = vueDe(378, 378, { etat: 'finie', ms: 684_000, resteMs: 0, rates: [] });

const scenes = {
  'lect-marche': bloc(vueDe(378, 164)),
  'lect-retenue': bloc(vueDe(378, 164, { attend: 'reponse' })),
  'lect-modele': bloc(vueDe(378, 164, { attend: 'modele' })),
  'lect-pause': bloc(vueDe(378, 164, { etat: 'pause' })),
  'lect-pause-raison': bloc(vueDe(378, 164, { etat: 'pause', raison: 'Le dossier « F:\\Compta\\2026\\Factures » n’est plus là. Rebranchez son disque, puis reprenez la lecture.' })),
  'lect-arretee': bloc(vueDe(378, 164, { etat: 'arretee' })),
  'lect-finie': bloc(FINIE, [...ENTRE_TEMPS, AVIS, TOTAL]),
  'lect-finie-suite': bloc(FINIE, [AVIS, TOTAL]),
  'lect-11': bloc(vueDe(11, 4, { doutes: [2], rates: [], resteMs: 24_000 })),
  'lect-4000': bloc(vueDe(4000, 1530, { doutes: [230, 611, 880, 1400], rates: [1020, 1021], resteMs: 7_900_000 })),
  'lect-bulle': async a => {
    await montrer(a, vueDe(4000, 1530, { doutes: [230, 611, 880, 1400], rates: [1020, 1021], resteMs: 7_900_000 }));
    await a.survol('.lecture-carres');
    await a.pause(700);
  },
  'lect-petit': petit(vueDe(378, 164)),
  'lect-petit-11': petit(vueDe(11, 4, { doutes: [2], rates: [], resteMs: 24_000 })),
  'lect-petit-4000': petit(vueDe(4000, 1530, { resteMs: 7_900_000 })),
  'lect-petit-retenue': petit(vueDe(378, 164, { attend: 'creation' })),
  'lect-petit-pause': petit(vueDe(378, 164, { etat: 'pause', raison: 'Le dossier n’est plus là.' })),
  'lect-petit-finie': petit(FINIE),
  'lect-accord': a =>
    enCours(a, [{ role: 'user', content: 'Trie ces factures par fournisseur et donne-moi le total de l’année.' }], {
      ms: 5000,
      etat: 'attente',
      etape: { genre: 'attend', resume: 'Factures', accord: true, ms: 2000 },
      attente: { kind: 'accord', id: 'envoi-1', outil: 'ask_each_file', genre: 'envoi', raison: 'envoi', lieu: 'dedans', fichiers: 378, detail: 'Factures', toujours: null, unique: false },
    }, { titre: TITRE }),
};
for (const scene of Object.values(scenes)) scene.seule = true;
export default scenes;
