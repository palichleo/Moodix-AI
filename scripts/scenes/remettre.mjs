/** Ranger des fichiers, puis les remettre comme avant une réponse (notes/deuxieme-front/maquettes, `3-ranger` et `4-tout-remettre`). */
import { ACCORD, enCours, finie, passage, pensee } from './fil.mjs';

const REPONSE = 'reponse-1',
  APPEL = 'appel-range',
  DOSSIER = 'C:\\Users\\moi\\Documents\\Factures',
  TITRE = 'Mes factures';
const DEMANDE = { role: 'user', content: 'Range mes factures par année et par fournisseur.' };
const DEPLACEMENTS = [
  ['facture_mars_edf.pdf', '2026\\EDF\\2026-03 EDF.pdf'],
  ['scan0012.pdf', '2026\\Free\\2026-03 Free.pdf'],
  ['IMG_2231.pdf', '2026\\Loyer\\2026-03 Loyer.pdf'],
  ...Array.from({ length: 27 }, (_, i) => [`document (${i + 1}).pdf`, `2026\\EDF\\2026 (${i + 1}).pdf`]),
];
const RANGE = [
  DEMANDE,
  ...passage(
    '',
    [
      {
        appel: { id: APPEL, type: 'function', function: { name: 'move', arguments: JSON.stringify({ moves: DEPLACEMENTS.map(([from, to]) => ({ from, to })) }) } },
        resultat: { role: 'tool', tool_call_id: APPEL, content: 'Moved 29 of 30. Skipped 1:\n- scan0012.pdf -> 2026\\Free\\2026-03 Free.pdf: destination already exists' },
        etape: { genre: 'ecrit', ms: 2100, appel: APPEL, resume: 'facture_mars_edf.pdf → 2026\\EDF\\2026-03 EDF.pdf (+213)' },
      },
    ],
    { avant: [pensee('Je lis les noms et les dates.', 12)] },
  ),
  { role: 'assistant', content: 'Vos 214 factures sont rangées par année, puis par fournisseur. Trois portaient un nom déjà pris : elles sont restées où elles étaient.', etapes: [], bilan: { ms: 68_000, lus: 905, ecrits: 62 } },
];
const fichier = (nom, raison = null) => ({ quoi: 'deplace', modifie: false, dossier: false, chemin: `${DOSSIER}\\${nom}`, nom, de: null, appels: [APPEL], etat: 'fait', raison });
const laisse = (raison, nom) => ({ chemin: `${DOSSIER}\\${nom}`, nom, raison, detail: null, reponse: null });
const reponse = plus => ({ id: REPONSE, quand: '2026-12-24T09:00:00Z', appels: [APPEL], commande: false, aRemettre: 214, aRetablir: 0, fichiers: [fichier('2026-03 EDF.pdf')], ...plus });

/** La réponse finie, et ce que le serveur dit d'elle : `sienne` (la liste), `prevu` (la prévision), `fait` (la remise). */
async function rangee(a, { sienne = reponse(), prevu = {}, fait = null } = {}) {
  if (fait) await a.remplacer(`/${REPONSE}/remettre`, fait);
  await a.remplacer('?sens=', { sens: 'remettre', reviennent: 0, deplaces: 0, retires: [], laisses: [], commande: false, ...prevu });
  await a.remplacer('/api/changements/', { reponses: [sienne], oublie: false, enCours: false });
  await finie(a, RANGE, TITRE);
  await a.attendre(`document.querySelector('.message-actions [data-dite]')`, 8000);
}
const ICONE = '.message-actions [data-dite]';
/** La souris vient sur la réponse, puis sur son icône : sa rangée paraît, et sa bulle. */
async function surLIcone(a) {
  await a.survol('.message.assistant .message-body');
  await a.pause(300);
  await a.survol(ICONE);
  await a.pause(900);
}
async function question(a, options) {
  await rangee(a, options);
  await surLIcone(a);
  await a.clic(ICONE);
  await a.attendre(`document.querySelector('#demandes .remettre-liste')`, 6000);
  await a.souris(8, 400);
  await a.pause(500);
}
const DESSIN = { reviennent: 212, deplaces: 212, retires: ['sommaire.csv'], laisses: [laisse('change', '2026-02 EDF.pdf'), laisse('change', '2026-01 EDF.pdf')] };
const TOUTES = ['change', 'reponse-suivante', 'absent', 'place-prise', 'trop-gros', 'trop-ancien', 'pas-garde', 'interrompu', 'disque-absent', 'refuse'];
const seule = faire => Object.assign(faire, { seule: true });

export default {
  ranger: seule(a =>
    enCours(
      a,
      [DEMANDE, { role: 'assistant', content: 'J’ai lu vos 214 factures. Voici où je mettrais chacune.', etapes: [] }],
      {
        ms: 61_000,
        etat: 'attente',
        vitesses: { lus: 905, ecrits: 62 },
        etape: { genre: 'attend', pour: 'ecrit', resume: 'facture_mars_edf.pdf → 2026\\EDF\\2026-03 EDF.pdf (+213)', accord: true, ms: 2000 },
        attente: {
          ...ACCORD, qui: undefined, outil: 'move', genre: 'ecriture', lieu: 'dehors', raison: 'dehors', detail: 'facture_mars_edf.pdf → 2026\\EDF\\2026-03 EDF.pdf (+213)',
          toujours: 'ecriture-dossier', dossier: DOSSIER,
          rangement: { total: 214, dossiers: 0, pris: 3, absents: 0, refuses: 0, dossier: DOSSIER },
          ecrit: { texte: DEPLACEMENTS.map(([de, vers]) => `${de}  →  ${vers}`).join('\n'), reste: 214 - DEPLACEMENTS.length },
        },
      },
      { titre: TITRE },
    ).then(() => a.pause(600)),
  ),
  'ranger-trace': seule(async a => {
    await rangee(a);
    await a.js(`document.querySelector('.message.assistant > .tete').click()`);
    await a.pause(400);
    await a.js(`[...document.querySelectorAll('.trace .ligne')].at(-1).click()`);
    await a.pause(500);
  }),
  'remettre-icone': seule(async a => {
    await rangee(a);
    await surLIcone(a);
  }),
  remettre: seule(a => question(a, { prevu: DESSIN })),
  // Pressé : la coche et « Fichiers remis », un instant.
  'remettre-fait': seule(async a => {
    await question(a, { prevu: DESSIN, fait: { revenus: 213, laisses: DESSIN.laisses, reponses: [reponse({ aRemettre: 2, aRetablir: 213 })], message: null, revision: null } });
    // (L'image vient après la seconde et demie où l'icône le dit : l'heure de la page attend.)
    await a.js(`(() => { const vrai = window.setTimeout; window.setTimeout = (faire, ms, ...reste) => vrai(faire, ms === 1600 ? 60000 : ms, ...reste); })()`);
    await a.clic('#demandes .bouton.oui');
    await a.pause(500);
  }),
  'retablir-icone': seule(async a => {
    await rangee(a, { sienne: reponse({ aRemettre: 0, aRetablir: 213 }) });
    await surLIcone(a);
  }),
  'remettre-grise': seule(async a => {
    await rangee(a, { sienne: reponse({ aRemettre: 0, fichiers: [fichier('archive.zip', 'trop-gros'), fichier('photos.zip', 'trop-gros')] }) });
    await surLIcone(a);
  }),
  // Toutes les raisons à la fois : la liste défile dans son bloc.
  'remettre-longue': seule(async a => {
    await question(a, {
      prevu: {
        reviennent: 5, deplaces: 3, retires: ['sommaire.csv', 'index.csv'], commande: true,
        laisses: TOUTES.flatMap((raison, rang) => (rang % 2 ? [laisse(raison, `facture ${rang}.pdf`)] : [laisse(raison, `a${rang}.pdf`), laisse(raison, `b${rang}.pdf`)])),
      },
    });
  }),
};
