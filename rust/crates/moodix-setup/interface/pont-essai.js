// Le faux pont de mise au point : la page ouverte dans un navigateur, sans la fenêtre, montre l'état nommé après le
// « # » de son adresse (`installeur.html#03-modele-de-chat`), sans rien installer. Jamais livré : la fenêtre sert la
// page seule.
'use strict';
(() => {
  const r = m => installeur.recevoir(m);
  const etat = installeur.etat;
  const U = 'C:\\Users\\Léo\\AppData\\Local';
  const lieux = (disque = { nom: 'C:', libre: '28,1 Go', total: '495 Go', pris: 0.94, moodix: 0.01, manque: null }, besoin = '4,0 Go') =>
    r({ type: 'emplacements', programme: `${U}\\Programs\\Moodix`, donnees: `${U}\\Moodix`, modeles: `${U}\\Moodix\\models`, besoin, disque });
  const machine = (oui = true) => r({
    type: 'machine', creation: { oui, detail: oui ? 'Carte NVIDIA de 12 Go' : 'Carte NVIDIA obligatoire. La création en ligne reste possible.' }, carte: '12 Go',
    conseils: [
      { id: 'qwen8', nom: 'Qwen3 8B', detail: 'Le plus rapide', vision: false, taille: '5,0 Go' },
      { id: 'gemma12', nom: 'Gemma 3 12B', detail: '', vision: true, taille: '8,1 Go' },
      { id: 'qwen14', nom: 'Qwen3 14B', detail: 'Plus réfléchi, plus lent', vision: false, taille: '9,0 Go' },
    ],
  });
  const JOURNAL = [
    `Dossier : ${U}\\Programs\\Moodix`, 'Extraction : moodix.exe', 'Extraction : public\\index.html', 'Raccourci : Bureau\\Moodix.lnk',
    'Extraction : runner\\moodix_runner\\__init__.py', 'Extraction : runner\\downloads.json', 'Téléchargement : ffmpeg-8.0-essentials_build.zip',
    'Installé : FFmpeg 8.0', 'Téléchargement : Qwen3-ASR (dictée), en attente', 'Connexion à github.com…', 'Téléchargement : llama-b12977-bin-win-cuda-13.5-x64.zip',
  ];
  const parcours = (pourcent, enCours = 'moteur-chat', autres = {}) => r({
    type: 'parcours', vue: {
      pourcent, journal: JOURNAL, fini: false, programme: true, annulee: false,
      elements: ['programme', 'ffmpeg', 'moteur-chat', 'dictee', 'python'].map(element => ({
        element, poids: 1, ...(autres[element] ?? { etat: element === enCours ? 'en-cours' : 'attente' }),
      })),
    },
  });
  const enLigne = (extra = {}) => r({
    type: 'en-ligne', chatgpt: { connected: false, pending: false }, openrouter: { connected: false }, claude: { connected: false },
    presets: { openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' }, mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' }, groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' }, ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' }, lmstudio: { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' }, custom: { name: 'Autre', baseUrl: '' } },
    ...extra,
  });
  const depart = (mode = 'installer', extra = {}) => r({ type: 'depart', mode, systeme: 'windows', installee: '1.0', ouvert: false, bureau: true, webkit: { presente: true }, ...extra });
  const ETATS = {
    '01-accueil': () => { depart(); lieux(); },
    '02-ou-installer': () => { depart(); machine(); lieux(); installeur.aller('ou'); },
    '03-modele-de-chat': () => { depart(); parcours(46); installeur.aller('modele'); },
    '04-installation-en-cours': () => { depart(); etat.modeleChoisi = true; parcours(46); installeur.aller('installation'); },
    '05-termine-etat-final': () => { depart(); installeur.aller('termine'); },
    '06-modele-local-aucun-choix': () => { depart(); machine(); parcours(46); installeur.aller('local'); },
    '06b-modele-a-telecharger': () => { depart(); machine(); parcours(46); etat.local.pick = 'gemma12'; installeur.aller('local'); },
    '07-modele-local-mon-fichier': () => {
      depart(); parcours(52); installeur.aller('local');
      r({ type: 'fichier', quoi: 'modele', chemin: 'D:\\Modèles\\gemma-3-12b-it-Q4_K_M.gguf', nom: 'gemma-3-12b-it-Q4_K_M.gguf', taille: '7,3 Go', dossier: 'D:\\Modèles' });
      r({ type: 'fichier', quoi: 'projecteur', chemin: 'D:\\Modèles\\mmproj-gemma-3-12b-f16.gguf', nom: 'mmproj-gemma-3-12b-f16.gguf', taille: '0,8 Go', dossier: 'D:\\Modèles' });
    },
    '08-en-ligne-chatgpt-en-attente': () => { depart(); parcours(58); installeur.aller('enligne'); enLigne({ chatgpt: { pending: true } }); },
    '09-en-ligne-claude-cle-refusee': () => {
      depart(); parcours(58); etat.service = 'claude'; etat.claude = { cle: 'sk-ant-api03-Xk9w…', refusee: true, attend: false, texte: '' };
      installeur.aller('enligne'); enLigne();
    },
    '10-en-ligne-openrouter-connecte': () => { depart(); parcours(58); etat.service = 'openrouter'; installeur.aller('enligne'); enLigne({ openrouter: { connected: true } }); },
    '11-en-ligne-autre-service': () => {
      depart(); parcours(58); etat.service = 'autre'; Object.assign(etat.autre, { preset: 'mistral', modele: 'mistral-medium-latest', adresse: 'https://api.mistral.ai/v1' });
      installeur.aller('enligne'); enLigne();
    },
    '12-reprendre-ancien-moodix': () => {
      depart(); installeur.aller('reprise');
      r({ type: 'apercu', dossier: 'D:\\Moodix', conversations: 142, prises: 38, bobines: 6, reglages: true, modeleConnu: true,
        ecartes: [{ partie: 'conversations', raison: 'fichier illisible', nombre: 2 }, { partie: 'prises', raison: 'sans fichier', nombre: 1 }] });
    },
    '12b-laisses-de-cote': () => { ETATS['12-reprendre-ancien-moodix'](); document.querySelector('[data-a=voir]').click(); },
    '13-deja-installe': () => depart('entretien'),
    '13b-mise-a-jour': () => depart('entretien', { installee: '0.7.1', nouvelle: '0.7.4' }),
    '14-desinstaller': () => depart('entretien', { desinstaller: { donnees: `${U}\\Moodix`, tailleDonnees: '12,4 Go', modeles: `${U}\\Moodix\\models`, tailleModeles: '31,0 Go', modelesAVous: false } }) || installeur.aller('desinstaller'),
    '15-reparation-terminee': () => { depart('entretien'); r({ type: 'repare', verifies: 2418, remis: 3 }); },
    '16-echec-element': () => {
      depart(); etat.modeleChoisi = true; installeur.aller('installation');
      parcours(71, 'dictee', { programme: { etat: 'pret' }, ffmpeg: { etat: 'pret' }, 'moteur-chat': { etat: 'echec', raison: 'Pas de connexion à github.com.' } });
    },
    '02b-tout-dans-un-dossier': () => { depart(); machine(); r({ type: 'emplacements', programme: 'F:\\Moodix', donnees: 'F:\\Moodix\\Conversations', modeles: 'F:\\Moodix\\Modeles', besoin: '8,7 Go', disque: { nom: 'F:', libre: '205 Go', total: '1,3 To', pris: 0.85, moodix: 0.007, manque: null } }); installeur.aller('ou'); },
    '02c-dossier-refuse': () => { depart(); machine(); r({ type: 'emplacements', programme: 'C:\\Program Files\\Moodix', donnees: 'C:\\Program Files\\Moodix\\Conversations', modeles: 'C:\\Program Files\\Moodix\\Modeles', besoin: '8,7 Go', refuse: 'C:\\Program Files\\Moodix', disque: { nom: 'C:', libre: '28,1 Go', total: '495 Go', pris: 0.94, moodix: 0.01, manque: null } }); installeur.aller('ou'); },
    '17-disque-plein': () => { depart(); machine(); lieux({ nom: 'C:', libre: '2,4 Go', total: '495 Go', pris: 0.995, moodix: 0.005, manque: '1,6 Go' }); installeur.aller('ou'); },
    '18-sans-carte-nvidia': () => { depart(); machine(false); lieux({ nom: 'C:', libre: '28,1 Go', total: '495 Go', pris: 0.943, moodix: 0.003, manque: null }, '1,4 Go'); installeur.aller('ou'); },
    '19-moodix-encore-ouvert': () => { depart('entretien'); installeur.aller('ouvert'); },
    '20-linux-webkitgtk': () => depart('installer', { webkit: { presente: false, commande: 'sudo apt install libwebkit2gtk-4.1-0' } }),
    '21-desinstalle': () => { depart('entretien'); r({ type: 'desinstalle', restes: [] }); },
    '21b-desinstalle-un-reste': () => { depart('entretien'); r({ type: 'desinstalle', restes: ['F:\\Moodix\\x : refusé'] }); },
    '21c-mise-a-jour-a-finir': () => depart('entretien', { aFinir: true, nouvelle: '1.1' }),
    '22-cinq-modeles': () => {
      depart(); parcours(46);
      r({ type: 'machine', creation: { oui: true, detail: '' }, carte: null, conseils: [
        ['Qwen3.5 9B Instruct', '5,6 Go'], ['Gemma 3 12B Vision Instruct', '8,1 Go'], ['Mistral Small 3.2 24B Instruct 2506', '14,3 Go'],
        ['MiMo V2.6 Distill Qwen 9B', '6,4 Go'], ['GLM 4.6 Air Flash 30B A3B', '18,9 Go'],
      ].map(([nom, taille], i) => ({ id: 'm' + i, nom, detail: 'Éditeur officiel', vision: i % 2 === 1, taille })) });
      etat.local.pick = 'm4'; installeur.aller('local');
    },
  };
  const nom = decodeURIComponent(location.hash.slice(1)) || '01-accueil';
  window.ipc = { postMessage: texte => console.debug('vers la fenêtre', texte) };
  (ETATS[nom] ?? ETATS['01-accueil'])();
  window.ETATS_ESSAI = Object.keys(ETATS);
})();
