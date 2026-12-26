/**
 * Ranger des fichiers, puis les remettre comme avant une réponse : la question prend la place de la saisie
 * (notes/deuxieme-front/maquettes, `3-ranger` ; `a-redessiner/A-amelioree`).
 */
import { ACCORD, auPetitChat, enCours, finie, passage, pensee } from './fil.mjs';
import { deuxProgrammes } from './programmes.mjs';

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
const nomDe = chemin => chemin.split('\\').at(-1);
const fichier = (ici, { raison = null, de = null, quoi = de ? 'deplace' : 'modifie', etat = 'fait' } = {}) => ({ quoi, modifie: false, dossier: false, chemin: `${DOSSIER}\\${ici}`, nom: nomDe(ici), de: de && `${DOSSIER}\\${de}`, appels: [APPEL], etat, raison });
const laisse = (raison, ici) => ({ chemin: `${DOSSIER}\\${ici}`, nom: nomDe(ici), raison, detail: null, reponse: null });
// 212 factures rangées par année puis par fournisseur, et leur sommaire, créé.
const FOURNISSEURS = ['EDF', 'Free', 'Loyer', 'Eau', 'Orange', 'Mutuelle', 'Gaz', 'Assurance'],
  FACTURES = Array.from({ length: 212 }, (_, i) => {
    const rang = 2026 * 12 + 2 - Math.floor(i / 8),
      an = Math.floor(rang / 12),
      nom = FOURNISSEURS[i % 8],
      mois = String((rang % 12) + 1).padStart(2, '0');
    return fichier(`${an}\\${nom}\\${an}-${mois} ${nom}.pdf`, {
      de: ['facture_mars_edf.pdf', 'scan0012.pdf', 'IMG_2231.pdf'][i] ?? [`scan${1400 - i}.pdf`, `IMG_${2230 - i * 3}.pdf`, `${nom.toLowerCase()}_${mois}.pdf`, `document (${i}).pdf`][i % 4],
    });
  }),
  SOMMAIRE = fichier('sommaire.csv', { quoi: 'cree' });
const reponse = plus => ({ id: REPONSE, quand: '2026-12-24T09:00:00Z', appels: [APPEL], commande: false, aRemettre: 213, aRetablir: 0, fichiers: [...FACTURES, SOMMAIRE], ...plus });

/** La réponse finie, et ce que le serveur dit d'elle : `sienne` (la liste), `prevu` (la prévision), `fait` (la remise) ; `ouvrir` la montre. */
async function rangee(a, { sienne = reponse(), prevu = {}, fait = null, ouvrir = a => finie(a, RANGE, TITRE) } = {}) {
  if (fait) await a.remplacer(`/${REPONSE}/remettre`, fait);
  await a.remplacer('?sens=', { sens: 'remettre', reviennent: 0, deplaces: 0, retires: [], laisses: [], commande: false, ...prevu });
  await a.remplacer('/api/changements/', { reponses: [sienne], oublie: false, enCours: false });
  await ouvrir(a);
  await a.attendre(`document.querySelector('.message-actions [data-dite], .note-du-fil.remis')`, 8000);
}
const ICONE = '.message-actions [data-dite]',
  REGENERER = '.message-actions [data-geste="refaire"]',
  MODIFIER = '.message-actions [data-geste="ecrit"]';
/** La souris vient sur la réponse (pour Modifier, sur le message), puis sur l'icône : sa rangée paraît, et sa bulle. */
async function surLIcone(a, icone = ICONE) {
  await a.survol(icone === MODIFIER ? '.message.user .message-body' : '.message.assistant .message-body');
  await a.pause(300);
  await a.survol(icone);
  await a.pause(900);
}
async function presser(a, icone = ICONE) {
  await surLIcone(a, icone);
  await a.clic(icone);
  await a.attendre(`document.querySelector('#chat-form .interroge')`, 6000);
  await a.souris(8, 400);
  await a.pause(700);
}
async function question(a, options, icone) {
  await rangee(a, options);
  await presser(a, icone);
}
const laListe = async a => {
  await a.clic('.interroge-lien');
  await a.souris(8, 400);
  await a.pause(700);
};
const DESSIN = { reviennent: 210, deplaces: 210, retires: ['sommaire.csv'], laisses: [laisse('change', '2026\\Orange\\2026-01 Orange.pdf'), laisse('change', '2025\\Free\\2025-11 Free.pdf')] };
// Régénérée, ses changements annulés : elle n'est plus dans la conversation, la note du serveur y est.
const NOTE = { role: 'user', internal: true, content: 'Note from Axolithe, not written by the user: the user undid the file changes of an earlier answer of yours. Back as before it: sommaire.csv (removed, it was new); and 210 more. Left as they are now: 2026/Orange/2026-01 Orange.pdf; 2025/Free/2025-11 Free.pdf. Read a file again before relying on its content.' },
  PARTIE = { sienne: reponse({ appels: ['appel-parti'], aRemettre: 2, aRetablir: 211, fichiers: reponse().fichiers.map(un => ({ ...un, etat: DESSIN.laisses.some(({ chemin }) => chemin === un.chemin) ? 'fait' : 'remis' })) }) },
  AVANT = [{ role: 'user', content: 'Où sont mes factures ?' }, { role: 'assistant', content: 'Dans votre dossier Documents, en vrac : 214 fichiers.', etapes: [], bilan: { ms: 4_000, lus: 905, ecrits: 62 } }];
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
  'remettre-liste': seule(async a => {
    await question(a, { prevu: DESSIN });
    await laListe(a);
  }),
  // Des programmes tournent : leur bande monte avec le fil.
  'remettre-programmes': seule(a => question(a, { prevu: DESSIN, ouvrir: a => deuxProgrammes(a, RANGE) })),
  'remettre-clavier': seule(async a => {
    await question(a, { prevu: DESSIN });
    await a.touche('ArrowDown');
    await a.pause(500);
  }),
  // Un seul fichier ; un seul, créé : le remettre comme avant, c'est le supprimer.
  'remettre-un': seule(a => question(a, { sienne: reponse({ fichiers: [FACTURES[0]] }), prevu: { reviennent: 1, deplaces: 1 } })),
  'remettre-cree': seule(a => question(a, { sienne: reponse({ fichiers: [SOMMAIRE] }), prevu: { retires: ['sommaire.csv'] } })),
  // Rien ne peut revenir : la réponse est grisée, sa raison à côté.
  'remettre-rien': seule(a => question(a, { sienne: reponse({ fichiers: [FACTURES[0]] }), prevu: { laisses: [laisse('change', '2026\\EDF\\2026-03 EDF.pdf')] } })),
  retablir: seule(async a => {
    await question(a, { sienne: reponse({ aRemettre: 0, aRetablir: 213, fichiers: reponse().fichiers.map(un => ({ ...un, etat: 'remis' })) }), prevu: { sens: 'retablir', reviennent: 211, laisses: DESSIN.laisses } });
    await laListe(a);
  }),
  // Régénérer ou Modifier emporterait la réponse et son icône : la question vient avant.
  regenerer: seule(a => question(a, { prevu: DESSIN }, REGENERER)),
  'regenerer-liste': seule(async a => {
    await question(a, { prevu: DESSIN }, REGENERER);
    await laListe(a);
  }),
  'regenerer-un': seule(a => question(a, { sienne: reponse({ fichiers: [FACTURES[0]] }), prevu: { reviennent: 1, deplaces: 1 } }, REGENERER)),
  modifier: seule(a => question(a, { prevu: DESSIN }, MODIFIER)),
  'regenerer-petit': seule(async a => {
    await rangee(a, { prevu: DESSIN });
    await auPetitChat(a);
    await presser(a, REGENERER);
  }),
  // Ses changements annulés : une ligne le dit, sous le message reparti ; Modifier, au bout du fil tant qu'il attend dans la saisie.
  regeneree: seule(a => rangee(a, { ...PARTIE, ouvrir: a => finie(a, [...AVANT, NOTE, DEMANDE, { ...RANGE.at(-1), content: 'Je les ai laissées où elles sont : voici plutôt une liste par année.' }], TITRE) })),
  'regeneree-petit': seule(async a => {
    await rangee(a, { ...PARTIE, ouvrir: a => finie(a, [NOTE, DEMANDE, { ...RANGE.at(-1), content: 'Je les ai laissées où elles sont : voici plutôt une liste par année.' }], TITRE) });
    await auPetitChat(a);
  }),
  modifiee: seule(a => rangee(a, { ...PARTIE, ouvrir: a => finie(a, [...AVANT, NOTE, DEMANDE], TITRE, { incomplete: true }) })),
  // Le petit chat.
  'remettre-petit': seule(async a => {
    await rangee(a, { prevu: DESSIN });
    await auPetitChat(a);
    await presser(a);
  }),
  'remettre-petit-liste': seule(async a => {
    await question(a, { prevu: DESSIN });
    await auPetitChat(a);
    await laListe(a);
  }),
  // Pressé : la coche et « Fichiers remis », un instant.
  'remettre-fait': seule(async a => {
    await question(a, { prevu: DESSIN, fait: { revenus: 211, laisses: DESSIN.laisses, reponses: [reponse({ aRemettre: 2, aRetablir: 211 })], message: null, revision: null } });
    // (L'image vient après la seconde et demie où l'icône le dit : l'heure de la page attend.)
    await a.js(`(() => { const vrai = window.setTimeout; window.setTimeout = (faire, ms, ...reste) => vrai(faire, ms === 1600 ? 60000 : ms, ...reste); })()`);
    await a.clic('.interroge-reponse');
    await a.pause(500);
  }),
  'retablir-icone': seule(async a => {
    await rangee(a, { sienne: reponse({ aRemettre: 0, aRetablir: 213 }) });
    await surLIcone(a);
  }),
  'remettre-grise': seule(async a => {
    await rangee(a, { sienne: reponse({ aRemettre: 0, fichiers: [fichier('archive.zip', { raison: 'trop-gros' }), fichier('photos.zip', { raison: 'trop-gros' })] }) });
    await surLIcone(a);
  }),
  // Toutes les raisons à la fois : la liste défile dans son bloc.
  'remettre-longue': seule(async a => {
    const laisses = TOUTES.flatMap((raison, rang) => (rang % 2 ? [laisse(raison, `facture ${rang}.pdf`)] : [laisse(raison, `a${rang}.pdf`), laisse(raison, `b${rang}.pdf`)]));
    await question(a, {
      sienne: reponse({ fichiers: [...laisses.map(({ chemin }) => fichier(nomDe(chemin))), ...FACTURES.slice(0, 3), fichier('notes.txt'), fichier('budget.xlsx'), SOMMAIRE, fichier('index.csv', { quoi: 'cree' })] }),
      prevu: { reviennent: 5, deplaces: 3, retires: ['sommaire.csv', 'index.csv'], commande: true, laisses },
    });
    await laListe(a);
  }),
};
