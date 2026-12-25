/**
 * Chaque écran de l'installeur, mis dans son état par les messages que la fenêtre enverrait. Pour les captures et les
 * essais seulement (rust/outils/essai-installeur.mjs) : l'installeur ne le porte pas. Chaque fonction part telle quelle
 * dans la page ; elle ne lit donc rien d'ici, sauf ce que `avec` y met.
 */
const LIEUX = { type: 'emplacements', programme: 'C:\\Users\\moi\\AppData\\Local\\Programs\\Moodix', donnees: 'C:\\Users\\moi\\AppData\\Local\\Moodix', modeles: 'C:\\Users\\moi\\AppData\\Local\\Moodix\\models', besoin: '9,1 Go', refuse: null, disque: { nom: 'C:', libre: '214 Go', total: '495 Go', pris: 0.57, moodix: 0.02, manque: null } };
const DEPART = { type: 'depart', mode: 'installer', installee: null, porte: '0.7.164', nouvelle: null, plusAncien: false, aFinir: false, interrompue: false, reste: null, gardees: false, bureau: true, webkit: { presente: true }, desinstaller: null };
const DEJA = { ...DEPART, mode: 'entretien', installee: '0.7.146', desinstaller: { donnees: 'F:\\Moodix\\Conversations', modeles: 'F:\\Moodix\\Modeles', modelesAVous: false, tailleDonnees: '12,4 Go', tailleModeles: '61,0 Go' } };
const MACHINE = { type: 'machine', creation: { oui: true, detail: 'Carte NVIDIA de 12 Go' }, carte: '12 Go', conseils: [] };
const CONSEILS = [{ id: 'a', nom: 'Qwen3.5 4B', detail: 'Alibaba (Qwen)', licence: 'Apache 2.0', vision: true, taille: '4,5 Go' }];
const JOURNAL = ['Dossier : F:\\Moodix', 'Extraction : moodix.exe', 'Extraction : public/index.html', 'Extraction : runner/moodix_runner/__init__.py', 'Téléchargement : FFmpeg', 'Installé : FFmpeg 8.0', 'Téléchargement : llama-b12977-bin-win-cuda-13.5-x64.zip'];
const ELEMENTS = ['programme', 'ffmpeg', 'moteur-chat', 'dictee', 'python'];
const vue = (pourcent, autres = {}, plus = {}) => ({
  type: 'parcours',
  vue: {
    pourcent, journal: JOURNAL, fini: false, programme: true, annulee: false, modele: null, raccourci: true,
    elements: ELEMENTS.map(element => ({ element, poids: 1, ...(autres[element] ?? { etat: 'attente' }) })),
    ...plus,
  },
});
const EN_COURS = { programme: { etat: 'pret' }, ffmpeg: { etat: 'pret' }, 'moteur-chat': { etat: 'en-cours', fait: 312 * 2 ** 20, total: 578 * 2 ** 20 } };
const PRESETS = { openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' }, mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' }, groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' }, ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }, lmstudio: { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' }, custom: { name: 'Autre', baseUrl: '' } };
const EN_LIGNE = { type: 'en-ligne', chatgpt: { connected: false }, openrouter: { connected: false }, claude: { connected: false }, presets: PRESETS };
const APERCU = { type: 'apercu', dossier: 'D:\\Moodix', conversations: 214, prises: 3108, bobines: 12, reglages: true, modeleConnu: false, ecartes: [] };

/** `(page) => …` avec ses données, en texte : une suite de messages, puis des gestes. */
const avec = (messages, geste = '') => `async ({ r, etat, aller }) => { for (const m of ${JSON.stringify(messages)}) r(m); ${geste} }`;
const presser = mot => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(mot)}).click();`;

export const ETATS = {
  '01-accueil': avec([DEPART, LIEUX, MACHINE]),
  '01b-accueil-ancien-moodix': avec([DEPART, LIEUX, MACHINE, APERCU]),
  '01c-accueil-creations-gardees': avec([{ ...DEPART, gardees: true }, { ...LIEUX, programme: 'F:\\Moodix', donnees: 'F:\\Moodix\\Conversations', modeles: 'F:\\Moodix\\Modeles' }, MACHINE]),
  '01d-accueil-installation-coupee': avec([{ ...DEPART, interrompue: true }, LIEUX, MACHINE]),
  '01e-accueil-disque-plein': avec([DEPART, { ...LIEUX, disque: { ...LIEUX.disque, libre: '2,4 Go', pris: 0.995, manque: '6,7 Go' } }, MACHINE]),
  '01f-accueil-sans-nvidia': avec([DEPART, LIEUX, { ...MACHINE, creation: { oui: false, detail: 'Demande une carte NVIDIA' }, carte: null }]),
  '01g-accueil-pilote-ancien': avec([DEPART, LIEUX, { ...MACHINE, creation: { oui: false, detail: 'Demande un pilote NVIDIA plus récent' } }]),
  '02-dossiers': avec([DEPART, LIEUX, MACHINE], "aller('ou');"),
  '02b-dossiers-sans-nvidia-ancien': avec([DEPART, LIEUX, { ...MACHINE, creation: { oui: false, detail: 'Demande une carte NVIDIA' } }, APERCU], "aller('ou');"),
  '02c-dossier-refuse': avec([DEPART, { ...LIEUX, programme: 'C:\\Program Files\\Moodix', refuse: 'C:\\Program Files\\Moodix' }, MACHINE], "aller('ou');"),
  '03-installation': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('installation');"),
  '03b-installation-modele-choisi': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "etat.modele = 'Qwen3.5-9B-Q4_K_M.gguf'; aller('installation');"),
  '03c-installation-un-rate': avec([DEPART, LIEUX, MACHINE, vue(71, { ...EN_COURS, 'moteur-chat': { etat: 'echec', raison: 'La connexion à github.com s’est coupée.' }, dictee: { etat: 'en-cours', fait: 900 * 2 ** 20, total: 2700 * 2 ** 20 } })], "aller('installation');"),
  '03d-installation-trois-rates': avec([DEPART, LIEUX, MACHINE, vue(88, { programme: { etat: 'pret' }, ffmpeg: { etat: 'echec', raison: 'Le disque est plein.' }, 'moteur-chat': { etat: 'echec', raison: 'Le disque est plein.' }, dictee: { etat: 'echec', raison: 'Le disque est plein.' }, python: { etat: 'en-cours', fait: 0, total: 0 } })], "aller('installation');"),
  '03e-details': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('installation'); " + presser('Détails')),
  '03f-quitter': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('installation'); r({ type: 'quitter' });"),
  '04-modele-ici': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('local');"),
  '04b-modele-a-telecharger': avec([DEPART, LIEUX, { ...MACHINE, conseils: CONSEILS }, vue(46, EN_COURS)], "etat.local.pick = 'a'; aller('local');"),
  '04d-modele-sans-carte': avec([DEPART, LIEUX, { ...MACHINE, carte: null, conseils: [{ ...CONSEILS[0], lenteur: 'Sans carte graphique adaptée, la première réponse peut prendre plusieurs minutes.' }] }, vue(46, EN_COURS)], "etat.local.pick = 'a'; aller('local');"),
  '04c-modele-mon-fichier': avec([DEPART, LIEUX, MACHINE, vue(52, EN_COURS)], "aller('local'); r({ type: 'fichier', quoi: 'modele', chemin: 'x', nom: 'Qwen3.5-9B-Q4_K_M.gguf', taille: '5,6 Go', dossier: 'F:\\\\Modeles\\\\LLMs' });"),
  '05-chatgpt': avec([DEPART, LIEUX, MACHINE, vue(58, EN_COURS), EN_LIGNE], "aller('enligne');"),
  '05b-chatgpt-en-cours': avec([DEPART, LIEUX, MACHINE, vue(58, EN_COURS), { ...EN_LIGNE, chatgpt: { pending: true } }], "aller('enligne');"),
  '05c-claude-cle-refusee': avec([DEPART, LIEUX, MACHINE, vue(58, EN_COURS), EN_LIGNE], "etat.service = 'claude'; etat.claude = { cle: 'sk-ant-essai', refusee: true, attend: false, texte: '' }; aller('enligne');"),
  '05d-openrouter-connecte': avec([DEPART, LIEUX, MACHINE, vue(58, EN_COURS), { ...EN_LIGNE, openrouter: { connected: true } }], "etat.service = 'openrouter'; aller('enligne');"),
  '05e-autre-service': avec([DEPART, LIEUX, MACHINE, vue(58, EN_COURS), EN_LIGNE], "etat.service = 'autre'; Object.assign(etat.autre, { modele: 'mistral-medium-latest', adresse: 'https://api.mistral.ai/v1' }); aller('enligne');"),
  '06-fin': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "etat.modele = 'Qwen3.5-9B-Q4_K_M.gguf'; aller('installation'); r(" + JSON.stringify(vue(100, {}, { fini: true, elements: [{ element: 'programme', etat: 'pret' }] })) + ');'),
  '06b-fin-sans-modele': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('installation'); r(" + JSON.stringify(vue(100, {}, { fini: true, elements: [{ element: 'programme', etat: 'pret' }] })) + ');'),
  '06c-fin-il-manque': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "aller('installation'); r(" + JSON.stringify(vue(100, {}, { fini: true, elements: [{ element: 'programme', etat: 'pret' }, { element: 'dictee', etat: 'echec', raison: 'La connexion s’est coupée.' }] })) + ');'),
  '06d-fin-sans-raccourci': avec([DEPART, LIEUX, MACHINE, vue(46, EN_COURS)], "etat.modele = 'ChatGPT'; aller('installation'); r(" + JSON.stringify(vue(100, {}, { fini: true, raccourci: false, elements: [{ element: 'programme', etat: 'pret' }] })) + ');'),
  '07-mettre-a-jour': avec([{ ...DEJA, nouvelle: '0.7.164' }, LIEUX]),
  '07b-mise-a-jour-en-cours': avec([{ ...DEJA, nouvelle: '0.7.164' }, LIEUX], "etat.soin = 'maj'; aller('soin'); r({ type: 'moodix', etat: 'se-ferme' }); r({ type: 'avancee', fraction: 0.62 });"),
  '07c-moodix-cree': avec([{ ...DEJA, nouvelle: '0.7.164' }, LIEUX], "etat.soin = 'maj'; aller('soin'); r({ type: 'moodix', etat: 'occupe' });"),
  '07d-moodix-ne-repond-pas': avec([{ ...DEJA, nouvelle: '0.7.164' }, LIEUX], "etat.soin = 'maj'; aller('soin'); r({ type: 'moodix', etat: 'muet' });"),
  '07e-mise-a-jour-ratee': avec([{ ...DEJA, nouvelle: '0.7.164' }, LIEUX, { type: 'erreur', pendant: 'mettre-a-jour', texte: 'Le disque est plein.' }]),
  '07f-mise-a-jour-coupee': avec([{ ...DEJA, nouvelle: '0.7.164', aFinir: true }, LIEUX]),
  '08-deja-installe': avec([{ ...DEJA, installee: '0.7.164' }, LIEUX]),
  '08b-installeur-plus-ancien': avec([{ ...DEJA, installee: '0.7.200', plusAncien: true }, LIEUX]),
  '08c-reste-a-finir': avec([{ ...DEJA, installee: '0.7.164', reste: ['dictee', 'python'] }, LIEUX]),
  '08d-repare': avec([{ ...DEJA, installee: '0.7.164' }, LIEUX, { type: 'repare', remis: 3, suite: false }]),
  '09-desinstaller': avec([DEJA, LIEUX], "aller('desinstaller');"),
  '09b-desinstaller-modeles-a-vous': avec([{ ...DEJA, desinstaller: { ...DEJA.desinstaller, modelesAVous: true } }, LIEUX], "etat.retirer = { donnees: true, modeles: false }; aller('desinstaller');"),
  '09c-desinstalle': avec([DEJA, LIEUX, { type: 'desinstalle', restes: [], gardees: 'F:\\Moodix\\Conversations' }]),
  '10-installation-impossible': avec([DEPART, LIEUX, MACHINE, vue(12, { programme: { etat: 'echec', raison: 'Windows a refusé d’écrire un fichier de Moodix. Un antivirus ou un programme ouvert le tient sans doute : attendez un instant, puis réessayez.' } }, { programme: false, fini: true })], "aller('installation');"),
  '10b-moodix-ne-s-ouvre-pas': avec([DEJA, LIEUX, { type: 'erreur', pendant: 'ouvrir', texte: 'Un fichier de Moodix a disparu, sans doute retiré par un antivirus. Autorisez Moodix dans votre antivirus, puis réparez-le.' }]),
  '11-linux-webkitgtk': avec([{ ...DEPART, webkit: { presente: false, commande: 'sudo apt install libwebkit2gtk-4.1-0' } }, LIEUX]),
};
