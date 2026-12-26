/**
 * Chaque écran de l'installateur, mis dans son état par les messages que la fenêtre enverrait, aux noms des captures de la
 * maquette du 25/12. Pour les captures et les essais seulement (rust/outils/essai-installeur.mjs) : l'installateur ne le
 * porte pas. Chaque fonction part telle quelle dans la page ; elle ne lit donc rien d'ici, sauf ce que `avec` y met.
 */
const GO = 2 ** 30,
  MO = 2 ** 20;
const MOI = 'C:\\Users\\moi\\AppData\\Local\\',
  GGUF = 'Qwen3.5-9B-Q4_K_M.gguf';
const LIEUX = { type: 'emplacements', programme: MOI + 'Programs\\Axolithe', donnees: MOI + 'Axolithe', modeles: MOI + 'Axolithe\\models', besoin: '9,1 Go', dictee: '2,6 Go', refuse: null, disque: { nom: 'C:', libre: '214 Go', total: '495 Go', pris: 0.57, axolithe: 0.03, manque: null } };
const PLEIN = { ...LIEUX, disque: { ...LIEUX.disque, libre: '2,4 Go', pris: 0.995, manque: '6,7 Go' } };
const REFUSE = { ...LIEUX, programme: 'C:\\Program Files\\Axolithe', refuse: 'C:\\Program Files\\Axolithe' };
const PROFOND = { ...LIEUX, programme: 'D:\\Mes documents\\Programmes installés\\Intelligence artificielle\\Axolithe', donnees: 'D:\\Mes documents\\Programmes installés\\Intelligence artificielle\\Axolithe\\Conversations', modeles: 'D:\\Mes documents\\Programmes installés\\Intelligence artificielle\\Axolithe\\Modeles', profond: 'D:\\Mes documents\\Programmes installés\\Intelligence artificielle\\Axolithe', tropProfond: 'Ce dossier est trop profond pour Windows : choisissez-en un au chemin plus court.' };
const DEPART = { type: 'depart', mode: 'installer', installee: null, porte: '0.7.344', nouvelle: null, plusAncien: false, aFinir: false, interrompue: false, reste: null, gardees: false, bureau: true, webkit: { presente: true }, desinstaller: null };
const DEJA = { ...DEPART, mode: 'entretien', installee: '0.7.344', desinstaller: { donnees: 'F:\\Axolithe\\Conversations', modeles: 'F:\\Axolithe\\Modeles', modelesAVous: false, tailleDonnees: '12,4 Go', tailleModeles: '61,0 Go', octetsDonnees: 12.4 * GO, octetsModeles: 61 * GO } };
const MAJ = { ...DEJA, installee: '0.7.146', nouvelle: '0.7.344' };
const MACHINE = { type: 'machine', creation: { oui: true, detail: 'Carte NVIDIA de 12 Go' }, carte: '12 Go', conseils: [] };
const SANS_CARTE = { ...MACHINE, creation: { oui: false, detail: 'Demande une carte NVIDIA' }, carte: null };
const PILOTE = { ...MACHINE, creation: { oui: false, detail: 'Demande un pilote NVIDIA plus récent' } };
const CONSEIL = { id: 'a', nom: 'Qwen3.5 4B', detail: 'Alibaba', licence: 'Apache 2.0', vision: true, taille: '4,5 Go' };
const JOURNAL = ['Dossier : ' + MOI + 'Axolithe', 'Extraction : axolithe.exe', 'Extraction : public/index.html', 'Extraction : runner/axolithe_runner/__init__.py', 'Téléchargement : FFmpeg', 'Installé : FFmpeg 8.0', 'Téléchargement : llama-b12977-bin-win-cuda-13.5-x64.zip'];
const APERCU = { type: 'apercu', dossier: 'D:\\Axolithe', conversations: 214, prises: 3108, bobines: 12, reglages: true, modeleConnu: false, ecartes: [] };
const PRESETS = { openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' }, mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' }, groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' }, ollama: { name: 'Ollama', baseUrl: 'http://localhost:11434/v1' }, lmstudio: { name: 'LM Studio', baseUrl: 'http://localhost:1234/v1' }, custom: { name: 'Autre', baseUrl: '' } };
const EN_LIGNE = { type: 'en-ligne', chatgpt: { connected: false }, openrouter: { connected: false }, claude: { connected: false }, presets: PRESETS };

const ELEMENTS = ['programme', 'ffmpeg', 'moteur-chat', 'dictee', 'python'],
  PRET = { etat: 'pret' },
  rate = raison => ({ etat: 'echec', raison }),
  enCours = (fait, total) => ({ etat: 'en-cours', fait: fait * MO, total: total * MO });
/** Un Windows neuf : Visual C++ a sa ligne, après le programme. */
const NEUF = ['programme', 'visual-cpp', ...ELEMENTS.slice(1)];
const vue = (pourcent, autres = {}, plus = {}, lignes = ELEMENTS) => ({
  type: 'parcours',
  vue: {
    pourcent, journal: JOURNAL, fini: false, programme: true, annulee: false, modele: null, raccourci: true,
    elements: lignes.map(element => ({ element, poids: 1, ...(autres[element] ?? { etat: 'attente' }) })),
    ...plus,
  },
});
const MOTEUR = (pourcent, fait) => vue(pourcent, { programme: PRET, ffmpeg: PRET, 'moteur-chat': enCours(fait, 578) });
const finie = (plus = {}, rates = []) => vue(100, {}, { fini: true, elements: [{ element: 'programme', etat: 'pret' }, ...rates], ...plus });

/** `(page) => …` avec ses données, en texte : une suite de messages, puis des gestes. */
const avec = (messages, geste = '') => `async ({ r, etat, aller }) => { for (const m of ${JSON.stringify(messages)}) r(m); ${geste} }`;
const NEUVE = [DEPART, LIEUX, MACHINE],
  /** L'installation en est à `parcours`, l'écran montré est `ecran` ; `avant` : ce qui a été choisi. */
  pendant = (parcours, ecran, avant = '', messages = NEUVE) => avec(messages, `${avant} etat.parcours = ${JSON.stringify(parcours.vue)}; aller('installation'); ${ecran === 'installation' ? '' : `aller('${ecran}');`}`),
  enLigne = (service, dit = {}, avant = '') => pendant(MOTEUR(58, 449), 'enligne', `etat.service = '${service}'; ${avant} r(${JSON.stringify({ ...EN_LIGNE, ...dit })});`),
  cle = (valeur, attend, refusee) => `etat.claude = ${JSON.stringify({ cle: valeur, attend, refusee, texte: '' })};`,
  soin = (quoi, messages, depart = MAJ) => avec([depart, LIEUX], `etat.soin = '${quoi}'; aller('soin'); for (const m of ${JSON.stringify(messages)}) r(m);`),
  coupee = (quoi, fraction, messages) => avec([], `localStorage.setItem('avancee', '${quoi}:${fraction}'); for (const m of ${JSON.stringify(messages)}) r(m);`);

export const ETATS = {
  '01-ouverture-premiere-ouverture': avec(NEUVE),
  '01b-ouverture-une-ancienne-version-est-la': avec([...NEUVE, APERCU]),
  '01c-ouverture-des-creations-gardees': avec([{ ...DEPART, gardees: true }, { ...LIEUX, programme: 'F:\\Axolithe', donnees: 'F:\\Axolithe\\Conversations', modeles: 'F:\\Axolithe\\Modeles' }, MACHINE]),
  '01d-ouverture-installation-coupee': coupee('installation', 0.34, [{ ...DEPART, interrompue: true }, LIEUX, MACHINE]),
  '01e-ouverture-disque-plein': avec([DEPART, PLEIN, MACHINE]),
  '01f-ouverture-sans-carte-nvidia': avec([DEPART, LIEUX, SANS_CARTE]),
  '01g-ouverture-pilote-trop-ancien': avec([DEPART, LIEUX, PILOTE]),
  '02-dossiers-les-dossiers': avec(NEUVE, "aller('dossiers');"),
  '02b-dossiers-ancienne-version-sans-carte': avec([DEPART, LIEUX, SANS_CARTE, APERCU], "aller('dossiers');"),
  '02c-dossiers-dossier-refuse': avec([DEPART, REFUSE, MACHINE], "aller('dossiers');"),
  '02f-accueil-dossier-trop-profond': avec([DEPART, PROFOND, MACHINE]),
  '02g-dossiers-dossier-trop-profond': avec([DEPART, PROFOND, MACHINE], "aller('dossiers');"),
  '02d-dossiers-disque-plein': avec([DEPART, PLEIN, MACHINE], "aller('dossiers');"),
  '02e-dossiers-lecture-de-l-ancien': avec(NEUVE, "etat.ancien = { lecture: true }; aller('dossiers');"),
  '03-installation-en-cours': pendant(MOTEUR(46, 321), 'installation'),
  '03b-installation-modele-choisi': pendant(MOTEUR(46, 321), 'installation', `etat.modele = '${GGUF}';`),
  '03c-installation-un-element-rate': pendant(vue(71, { programme: PRET, ffmpeg: PRET, 'moteur-chat': rate('La connexion à github.com s’est coupée.'), dictee: enCours(198, 2765) }), 'installation'),
  '10c-installation-mauvais-fichier-localise': pendant(vue(74, { programme: PRET, ffmpeg: PRET, 'moteur-chat': rate('La connexion à github.com s’est coupée.'), dictee: enCours(790, 2765) }), 'installation', "etat.moteurRefuse = 'Ce fichier n’est pas llama-server : ollama.exe ne répond pas comme llama-server. Choisissez llama-server.exe dans le dossier de llama.cpp (pas llama, llama-cli ni Ollama).';"),
  '03d-installation-trois-rates': pendant(vue(88, { programme: PRET, ffmpeg: rate('Le disque est plein.'), 'moteur-chat': rate('Le disque est plein.'), dictee: rate('Le disque est plein.'), python: enCours(0, 0) }), 'installation'),
  '03h-installation-visual-cpp': pendant(vue(31, { programme: PRET, 'visual-cpp': enCours(9, 25) }, {}, NEUF), 'installation'),
  '03i-installation-visual-cpp-refuse': pendant(vue(64, { programme: PRET, 'visual-cpp': rate('Visual C++ n’a pas pu être installé. Acceptez la demande de Windows, puis réessayez.'), ffmpeg: PRET, 'moteur-chat': enCours(321, 578) }, {}, NEUF), 'installation'),
  '03j-installation-visual-cpp-hors-ligne': pendant(vue(64, { programme: PRET, 'visual-cpp': rate('Visual C++, dont le moteur a besoin, n’a pas pu être téléchargé. Vérifiez votre connexion, puis réessayez.'), ffmpeg: PRET, 'moteur-chat': enCours(321, 578) }, {}, NEUF), 'installation'),
  '03e-installation-details': pendant(MOTEUR(46, 321), 'details'),
  '03f-installation-on-ferme-la-fenetre': pendant(MOTEUR(46, 321), 'installation', '').replace(/ }$/, " r({ type: 'quitter' }); }"),
  '03g-installation-tout-retirer': pendant(MOTEUR(46, 321), 'installation').replace(/ }$/, " etat.descente = 0.46; aller('retrait'); }"),
  '04b-modele-sur-cet-ordinateur-un-modele-conseille': pendant(MOTEUR(46, 321), 'local', '', [DEPART, LIEUX, { ...MACHINE, conseils: [CONSEIL] }]),
  '04-modele-sur-cet-ordinateur-aucun-conseil': pendant(MOTEUR(46, 321), 'local'),
  '04c-modele-sur-cet-ordinateur-votre-fichier': pendant(MOTEUR(52, 385), 'local', `r(${JSON.stringify({ type: 'fichier', quoi: 'modele', chemin: 'x', nom: GGUF, taille: '5,6 Go', dossier: 'F:\\Modeles\\LLMs' })});`),
  '04d-modele-sur-cet-ordinateur-sans-carte-adaptee': pendant(MOTEUR(46, 321), 'local', "etat.local.pick = 'a';", [DEPART, LIEUX, { ...SANS_CARTE, conseils: [{ ...CONSEIL, lenteur: 'Sans carte graphique adaptée, la première réponse peut prendre plusieurs minutes.' }] }]),
  '05-modele-en-ligne-chatgpt': enLigne('chatgpt'),
  '05b-modele-en-ligne-connexion-en-cours': enLigne('chatgpt', { chatgpt: { pending: true } }),
  '05i-modele-en-ligne-chatgpt-connecte': enLigne('chatgpt', { chatgpt: { connected: true, email: 'moi@exemple.fr' } }),
  '05f-modele-en-ligne-claude': enLigne('claude'),
  '05g-modele-en-ligne-cle-en-verification': enLigne('claude', {}, cle('sk-ant-essai', true, false)),
  '05c-modele-en-ligne-cle-refusee': enLigne('claude', {}, cle('sk-ant-essai', false, true)),
  '05h-modele-en-ligne-openrouter': enLigne('openrouter'),
  '05d-modele-en-ligne-openrouter-connecte': enLigne('openrouter', { openrouter: { connected: true } }),
  '05e-modele-en-ligne-autre-service': enLigne('autre', {}, "etat.autre.modele = 'mistral-medium-latest';"),
  '06-fin-installe': pendant(finie(), 'fin', `etat.modele = '${GGUF}';`),
  '06b-fin-sans-modele-de-chat': pendant(finie(), 'fin'),
  '06c-fin-il-manque-un-element': pendant(finie({}, [{ element: 'dictee', etat: 'echec', raison: 'La connexion s’est coupée.' }]), 'fin'),
  '06d-fin-sans-raccourci': pendant(finie({ raccourci: false }), 'fin', "etat.modele = 'ChatGPT';"),
  '07-mise-a-jour-une-nouvelle-version': avec([MAJ, LIEUX]),
  '07g-mise-a-jour-axolithe-se-ferme': soin('maj', [{ type: 'axolithe', etat: 'se-ferme' }]),
  '07c-mise-a-jour-axolithe-cree': soin('maj', [{ type: 'axolithe', etat: 'occupe' }]),
  '07d-mise-a-jour-axolithe-ne-repond-pas': soin('maj', [{ type: 'axolithe', etat: 'muet' }]),
  '07b-mise-a-jour-en-cours': soin('maj', [{ type: 'axolithe', etat: 'se-ferme' }, { type: 'avancee', fraction: 0.62 }]),
  '07h-mise-a-jour-finie': avec([MAJ, LIEUX, { type: 'mis-a-jour', version: '0.7.344', suite: false }]),
  '07f-mise-a-jour-mise-a-jour-coupee': coupee('maj', 0.62, [{ ...MAJ, aFinir: true }, LIEUX]),
  '07e-mise-a-jour-ratee': avec([MAJ, LIEUX, { type: 'erreur', pendant: 'mettre-a-jour', texte: 'Le disque est plein.' }]),
  '08-deja-installe-la-meme-version': avec([DEJA, LIEUX]),
  '08b-deja-installe-installateur-plus-ancien': avec([{ ...DEJA, installee: '0.7.380', plusAncien: true }, LIEUX]),
  '08c-deja-installe-il-reste-des-elements': avec([{ ...DEJA, reste: ['dictee', 'python'] }, LIEUX]),
  '08e-deja-installe-reparation-en-cours': soin('reparer', [{ type: 'avancee', fraction: 0.41 }], DEJA),
  '08d-deja-installe-repare': avec([DEJA, LIEUX, { type: 'repare', remis: 3, suite: false }]),
  '08f-deja-installe-rien-a-remettre': avec([DEJA, LIEUX, { type: 'repare', remis: 0, suite: false }]),
  '08g-deja-installe-ratee': avec([DEJA, LIEUX, { type: 'erreur', pendant: 'reparer', texte: 'Le disque est plein.' }]),
  '09-desinstaller-ce-qui-reste': avec([DEJA, LIEUX], "aller('desinstaller');"),
  '09b-desinstaller-des-modeles-a-vous': avec([{ ...DEJA, desinstaller: { ...DEJA.desinstaller, modelesAVous: true } }, LIEUX], "etat.retirer = { donnees: true, modeles: false }; aller('desinstaller');"),
  '09d-desinstaller-en-cours': soin('desinstaller', [{ type: 'avancee', fraction: 0.55 }], DEJA),
  '09c-desinstaller-desinstalle': avec([DEJA, LIEUX, { type: 'desinstalle', restes: [], gardees: 'F:\\Axolithe\\Conversations' }]),
  '09f-desinstaller-des-fichiers-restent': avec([DEJA, LIEUX, { type: 'desinstalle', restes: ['a', 'b'], gardees: 'F:\\Axolithe\\Conversations' }]),
  '09e-desinstaller-ratee': avec([DEJA, LIEUX, { type: 'erreur', pendant: 'desinstaller', texte: 'Un programme ouvert tient un de ses fichiers.' }]),
  '10-echecs-installation-impossible': pendant(vue(12, { programme: rate('Windows a refusé d’écrire un fichier d’Axolithe. Un antivirus ou un programme ouvert le tient sans doute : attendez un instant, puis réessayez.') }, { programme: false, fini: true }), 'installation'),
  '10b-echecs-axolithe-ne-s-ouvre-pas': avec([DEJA, LIEUX, { type: 'erreur', pendant: 'ouvrir', texte: 'Un fichier d’Axolithe a disparu, sans doute retiré par un antivirus. Autorisez Axolithe dans votre antivirus, puis réparez-le.' }]),
  '11-echecs-linux-sans-webkitgtk': avec([{ ...DEPART, webkit: { presente: false, commande: 'sudo apt install libwebkit2gtk-4.1-0' } }, LIEUX]),
};
