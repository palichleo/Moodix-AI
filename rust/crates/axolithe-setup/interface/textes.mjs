/** Les mots de l'installateur. On dit « vous », et peu. Un nom en « Bulle » : ce qui se lit au survol. */
export const T = {
  // L'accueil.
  sansCreation: 'Vos images et vos vidéos se créeront en ligne.',
  /** `detail` : pourquoi rien ne se crée ici (« Demande une carte NVIDIA », « Pas encore sur Mac »). */
  sansCreationBulle: detail => {
    const faut = detail.match(/^Demande (.+)$/)?.[1];
    return faut ? `Pour les créer sur cet ordinateur, il faut ${faut}.` : `Axolithe ne les crée ${detail.charAt(0).toLowerCase() + detail.slice(1)}.`;
  },
  toujoursLa: 'Vos conversations et vos créations sont toujours là.',
  installer: 'Installer',
  modifier: 'Modifier',
  localiser: 'Localiser',
  modifierDossier: 'Modifier le dossier',
  coupee: 'L’installation n’est pas finie',
  reprendre: 'Reprendre',
  reprendreBulle: 'Elle reprendra là où elle s’est arrêtée',
  reprise: (c, p) =>
    `${liste([c && pluriel(c, 'conversation'), p && pluriel(p, 'prise')].filter(Boolean)) || 'Les réglages'} ${c + p === 1 ? 'sera reprise' : c + p ? 'seront reprises' : 'seront repris'}`,
  repriseBulle: 'De votre ancienne version, sans y toucher',
  nePasReprendre: 'Ne pas reprendre',
  // Les dossiers.
  ou: 'Où installer Axolithe',
  programme: 'Programme',
  donnees: 'Conversations et créations',
  modeles: 'Modèles',
  dictee: 'Dictée',
  raccourci: 'Raccourci sur le Bureau',
  ancien: 'Ancienne version',
  ancienBulle: 'Pour reprendre ses conversations et ses prises, sans y toucher',
  ancienLecture: 'Lecture…',
  creation: 'Images et vidéos sur cet ordinateur',
  place: (besoin, libre, disque) => `Axolithe prend ${besoin} · ${libre} libres sur le disque ${disque.replace(':', '')}`,
  manque: (combien, disque) => `Il manque ${combien} sur le disque ${disque.replace(':', '')}.`,
  manqueQuoiFaire: 'Libérez de la place, ou changez de dossier.',
  refuse: dossier => `Windows ne laisse pas écrire dans ${dossier}.`,
  refuseQuoiFaire: 'Choisissez un autre dossier.',
  retour: 'Retour',
  // L'installation.
  installation: 'Installation d’Axolithe',
  preparation: 'Préparation',
  etapes: {
    programme: 'Axolithe',
    'visual-cpp': 'Microsoft Visual C++',
    reprise: 'Reprise de votre ancienne version',
    ffmpeg: 'Lecture et export des vidéos',
    'moteur-chat': 'Moteur du chat',
    dictee: 'Dictée',
    python: 'Moteur des images et des vidéos',
    'modele-chat': 'Votre modèle de chat',
  },
  manquent: {
    programme: 'Axolithe',
    'visual-cpp': 'Microsoft Visual C++',
    reprise: 'la reprise de votre ancienne version',
    ffmpeg: 'la lecture des vidéos',
    'moteur-chat': 'le moteur du chat',
    dictee: 'la dictée',
    python: 'le moteur des images et des vidéos',
    'modele-chat': 'votre modèle de chat',
  },
  sur: (fait, total) => `${fait} sur ${total}`,
  revenir: 'Revenir à l’installation',
  details: 'Détails',
  fermer: 'Fermer',
  reessayer: 'Réessayer',
  localiserLlama: 'Localiser un llama-server',
  modele: 'Votre modèle de chat',
  ici: 'Sur cet ordinateur',
  enLigne: 'En ligne',
  modeleEnLigne: 'en ligne',
  sansModele: 'Il lui faut un modèle de chat pour vous répondre',
  // La fin.
  installe: 'Axolithe est installé',
  reessayerBulle: 'Ou relancez cet installateur quand vous voudrez, il finira',
  sansRaccourci: 'Le raccourci n’a pas pu se créer. Axolithe est ici :',
  ouvrir: 'Ouvrir Axolithe',
  // Quitter au milieu.
  arreter: 'Arrêter l’installation ?',
  continuerInstallation: 'Continuer',
  plusTard: 'Reprendre plus tard',
  plusTardBulle: 'Ce qui est déjà téléchargé est gardé',
  toutRetirer: 'Tout retirer',
  toutRetirerBulle: 'Ce que vous aviez avant reste',
  retrait: 'Axolithe se retire',
  arret: 'L’installation s’arrête',
  arretDetail: 'Ce qui est déjà téléchargé est gardé.',
  // Le modèle de chat.
  localTitre: 'Un modèle sur cet ordinateur',
  fichier: 'Un fichier GGUF à vous',
  projecteur: 'Projecteur de vision',
  facultatif: 'Facultatif',
  projecteurBulle: 'Pour qu’il voie les images',
  retirer: 'Retirer',
  conseille: carte => (carte ? `Conseillé pour votre carte de ${carte.replace(',0 ', ' ')}` : 'Conseillé pour cet ordinateur'),
  lent: 'Lent, sans carte graphique adaptée',
  /** `c` : le modèle conseillé. */
  conseilBulle: c =>
    [c.lenteur && 'La première réponse peut prendre plusieurs minutes.', c.vision && 'Il voit les images.', `${[c.detail, c.licence && `licence ${c.licence}`].filter(Boolean).join(', ')}.`]
      .filter(Boolean)
      .join(' '),
  valider: 'Choisir ce modèle',
  faitesUnChoix: 'Choisissez un fichier d’abord.',
  enLigneTitre: 'Un modèle en ligne',
  services: { chatgpt: 'ChatGPT', claude: 'Claude', openrouter: 'OpenRouter', autre: 'Autre service' },
  sous: { chatgpt: 'Avec votre abonnement', claude: 'Avec une clé de la Console Anthropic', openrouter: 'Avec votre compte OpenRouter', autre: '' },
  dest: { chatgpt: 'Vos messages partiront chez OpenAI.', claude: 'Vos messages partiront chez Anthropic.', openrouter: 'Vos messages partiront chez OpenRouter, puis chez le fournisseur du modèle.' },
  destAutre: nom => `Vos messages partiront chez ${nom || 'ce service'}.`,
  destIci: 'Vos messages restent sur cet ordinateur.',
  raisons: { chatgpt: 'Connectez-vous d’abord.', claude: 'Donnez une clé valide d’abord.', openrouter: 'Connectez-vous d’abord.', autre: 'Donnez l’adresse et le nom du modèle d’abord.' },
  seConnecter: 'Se connecter',
  connexionEnCours: 'La connexion se finit dans votre navigateur.',
  rouvrir: 'Rouvrir la page',
  annuler: 'Annuler',
  connecte: compte => (compte ? `Connecté : ${compte}` : 'Connecté'),
  deconnecter: 'Se déconnecter',
  cle: 'Clé',
  cleFacultative: 'Clé, facultative',
  cleAcceptee: 'Clé acceptée',
  cleVerifiee: 'Vérification…',
  cleRefusee: 'Cette clé est refusée.',
  console: 'Ouvrir la Console',
  service: 'Service',
  /** Avant que la fenêtre ne les ait dits. */
  autres: { openai: 'OpenAI', mistral: 'Mistral', groq: 'Groq', ollama: 'Ollama', lmstudio: 'LM Studio', custom: 'Autre' },
  nomModele: 'Nom exact du modèle',
  adresse: 'Adresse',
  voit: 'Il voit les images',
  // Déjà installé.
  nomme: version => (version ? `Axolithe ${version}` : 'Axolithe'),
  deja: 'Cette version est déjà installée.',
  plusRecente: 'Cet installateur est plus ancien, il ne change rien.',
  majCoupee: 'La mise à jour n’est pas finie',
  majCoupeeDetail: 'Axolithe marche toujours, dans sa version d’avant.',
  resteDetail: quoi => `Il reste ${quoi}.`,
  terminer: 'Terminer',
  mettreAJour: 'Mettre à jour',
  reparer: 'Réparer',
  desinstaller: 'Désinstaller',
  miseAJour: 'Mise à jour',
  verification: 'Vérification des fichiers',
  seFerme: 'Axolithe se ferme. Tout est gardé.',
  occupe: 'Une création ou une réponse est en cours',
  occupeDetail: 'La suite se fera toute seule.',
  muet: 'Axolithe ne répond pas',
  muetDetail: 'Fermez-le, la suite se fera toute seule.',
  aJour: version => `Axolithe ${version} est installé`,
  seRouvre: 'Axolithe se rouvre.',
  repare: 'Axolithe est réparé',
  repareRien: 'Tous ses fichiers étaient bons.',
  repareRemis: n => `${pluriel(n, 'fichier')} remis en place.`,
  // Désinstaller.
  desinstallerTitre: 'Désinstaller Axolithe',
  toutReste: 'Vos conversations, vos créations et vos modèles restent.',
  perdu: quoi => `Supprimés pour de bon : ${quoi.toLowerCase()}.`,
  /** `combien` : « 12,4 Go », ou rien tant que les tailles ne sont pas lues. */
  desinstallerEt: combien => `Désinstaller et supprimer${combien ? ` ${combien}` : ''}`,
  aussiDonnees: 'Supprimer aussi mes conversations et mes créations',
  aussiModeles: 'Supprimer aussi mes modèles',
  modelesAVous: 'Ce dossier est à vous, Axolithe n’y touche pas',
  desinstallation: 'Désinstallation',
  desinstalle: 'Axolithe est désinstallé',
  gardees: 'Ce que vous avez fait est gardé dans',
  restes: n => `${pluriel(n, 'fichier')} n’${n > 1 ? 'ont' : 'a'} pas pu être retiré${n > 1 ? 's' : ''}.`,
  // Un échec : ce qui s'est passé, puis ce qui est gardé.
  echecs: {
    installer: ['Axolithe n’a pas pu s’installer', 'Rien de ce que vous aviez n’a changé.'],
    'mettre-a-jour': ['La mise à jour n’a pas pu se faire', 'Axolithe marche toujours, dans sa version d’avant.'],
    reparer: ['Axolithe n’a pas pu être réparé', 'Vos conversations et vos créations sont intactes.'],
    desinstaller: ['Axolithe n’a pas pu être désinstallé', 'Vos conversations et vos créations sont intactes.'],
    ouvrir: ['Axolithe ne s’ouvre pas', 'Vos conversations et vos créations sont intactes.'],
  },
  /** Une raison longue (axolithe-core/textes/fr.toml), dite en peu de mots : les boutons disent déjà quoi faire. */
  raison: texte => RAISONS.find(([longue]) => longue.test(texte))?.[1] ?? texte,
  // Linux.
  webkitTitre: 'Il manque WebKitGTK',
  webkitDetail: 'Axolithe en a besoin pour ouvrir sa fenêtre. Lancez cette commande dans un terminal, puis réessayez.',
  copier: 'Copier',
  copie: 'Copié',
  reduire: 'Réduire',
};

export const RAISONS = [
  [/^Ce fichier n’est pas llama-server/, 'Ce fichier n’est pas un llama-server.'],
  [/^Windows a refusé d’écrire un fichier d’Axolithe/, 'Un antivirus ou un programme ouvert tient sans doute un de ses fichiers.'],
  [/^Visual C\+\+, dont le moteur a besoin, n’a pas pu être téléchargé/, 'Visual C++ n’a pas pu être téléchargé. Vérifiez votre connexion.'],
  [/^Le fichier reçu n’est pas signé par Microsoft/, 'Le fichier reçu n’est pas signé par Microsoft.'],
  [/^Un fichier d’Axolithe a disparu/, 'Un de ses fichiers a disparu, sans doute retiré par un antivirus.\nAutorisez Axolithe dans l’antivirus, puis réparez-le.'],
];

const FINE = '\u202f';
/** « 3 108 prises », « 1 prise ». */
export function pluriel(n, mot) {
  const nombre = String(n).replace(/\B(?=(\d{3})+$)/g, FINE);
  return `${nombre} ${mot}${n > 1 ? 's' : ''}`;
}
/** « 1,2 Go », « 578 Mo » (comme `taille_en_mots`, src/lib.rs). */
export function taille(octets) {
  const go = octets / 2 ** 30;
  if (go >= 100) return `${Math.round(go)} Go`;
  if (go >= 1) return `${go.toFixed(1).replace('.', ',')} Go`;
  return `${Math.ceil(octets / 2 ** 20)} Mo`;
}
/** « la dictée », « la dictée et le moteur du chat ». */
export function liste(mots) {
  return mots.length > 1 ? `${mots.slice(0, -1).join(', ')} et ${mots.at(-1)}` : (mots[0] ?? '');
}
