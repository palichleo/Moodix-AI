/** Les mots de l'installeur. On dit « vous », et peu. */
export const T = {
  // L'accueil.
  phrase: 'Des images, des vidéos et des sons, créés sur votre ordinateur.',
  /** `detail` : pourquoi rien ne se crée ici (« Demande une carte NVIDIA », « Pas encore sur Mac »). */
  sansCreation: detail => {
    const enLigne = 'os images et vos vidéos se créeront en ligne.',
      manque = detail.match(/^Demande une? (.+)$/)?.[1];
    return manque ? `Sans ${manque}, v${enLigne}` : `V${enLigne}`;
  },
  toujoursLa: 'Vos conversations et vos créations sont toujours là.',
  installer: 'Installer',
  changer: 'Changer',
  changerDossier: 'Changer de dossier',
  coupee: 'L’installation n’est pas finie',
  coupeeDetail: 'Elle reprendra là où elle s’est arrêtée.',
  reprendre: 'Reprendre',
  reprise: (c, p) => `${liste([c && pluriel(c, 'conversation'), p && pluriel(p, 'prise')].filter(Boolean)) || 'Les réglages'} de votre ancien Moodix ${c + p === 1 ? 'sera reprise' : c + p ? 'seront reprises' : 'seront repris'}.`,
  nePasReprendre: 'Ne pas reprendre',
  // Les dossiers.
  ou: 'Où installer Moodix',
  programme: 'Programme',
  donnees: 'Conversations et créations',
  modeles: 'Modèles',
  dictee: 'Dictée',
  dicteeDetail: 'Parler à Moodix au lieu d’écrire · 2,7 Go',
  raccourci: 'Raccourci sur le Bureau',
  ancien: 'Ancien Moodix',
  ancienAucun: 'Reprendre ses conversations et ses prises, sans y toucher',
  ancienLecture: 'Lecture…',
  choisirDossier: 'Choisir son dossier',
  creation: 'Images et vidéos sur cet ordinateur',
  place: (besoin, libre, disque) => `Moodix prend ${besoin} · ${libre} libres sur le disque ${disque.replace(':', '')}`,
  manque: (combien, disque) => `Il manque ${combien} sur le disque ${disque.replace(':', '')}. Libérez de la place, ou changez de dossier.`,
  refuse: dossier => `Windows ne laisse pas écrire dans ${dossier}. Choisissez un autre dossier.`,
  retour: 'Retour',
  // L'installation.
  installation: 'Installation de Moodix',
  preparation: 'Préparation',
  etapes: {
    programme: 'Moodix',
    reprise: 'Reprise de votre ancien Moodix',
    ffmpeg: 'Lecture et export des vidéos',
    'moteur-chat': 'Moteur du chat',
    dictee: 'Dictée',
    python: 'Moteur des images et des vidéos',
    'modele-chat': 'Votre modèle de chat',
  },
  manquent: {
    programme: 'Moodix',
    reprise: 'la reprise de votre ancien Moodix',
    ffmpeg: 'la lecture des vidéos',
    'moteur-chat': 'le moteur du chat',
    dictee: 'la dictée',
    python: 'le moteur des images et des vidéos',
    'modele-chat': 'votre modèle de chat',
  },
  sur: (fait, total) => `${fait} sur ${total}`,
  avance: p => `Installation ${p} %`,
  details: 'Détails',
  fermer: 'Fermer',
  reessayer: 'Réessayer',
  localiserLlama: 'Localiser un llama-server',
  modele: 'Votre modèle de chat',
  ici: 'Sur cet ordinateur',
  enLigne: 'En ligne',
  modeleEnLigne: 'en ligne',
  sansModele: 'Moodix aura besoin d’un modèle de chat pour vous répondre.',
  // La fin.
  installe: 'Moodix est installé',
  ilManque: quoi => `Il manque encore ${quoi}.`,
  relancer: 'Relancez cet installeur quand vous voudrez : il finira.',
  sansRaccourci: dossier => `Le raccourci n’a pas pu se créer. Moodix est dans ${dossier}.`,
  ouvrir: 'Ouvrir Moodix',
  // Quitter au milieu.
  arreter: 'Arrêter l’installation ?',
  arreterDetail: 'Ce qui est déjà téléchargé est gardé.',
  continuerInstallation: 'Continuer',
  plusTard: 'Reprendre plus tard',
  toutRetirer: 'Tout retirer',
  retrait: 'Moodix se retire…',
  // Le modèle de chat.
  localTitre: 'Un modèle sur cet ordinateur',
  fichier: 'Fichier GGUF',
  aucunFichier: 'Aucun fichier choisi',
  choisir: 'Choisir',
  projecteur: 'Projecteur de vision',
  projecteurDetail: 'Facultatif, pour qu’il voie les images',
  retirer: 'Retirer',
  telecharger: carte => (carte ? `Ou un modèle à télécharger, pour votre carte de ${carte}` : 'Ou un modèle à télécharger'),
  voitImages: 'Voit les images',
  licence: nom => `Licence ${nom}`,
  valider: 'Choisir ce modèle',
  faitesUnChoix: 'Choisissez un fichier d’abord.',
  enLigneTitre: 'Un modèle en ligne',
  services: { chatgpt: 'ChatGPT', claude: 'Claude', openrouter: 'OpenRouter', autre: 'Autre service' },
  sous: { chatgpt: 'Avec votre abonnement, sans clé.', claude: 'Avec une clé de la Console Anthropic.', openrouter: 'Avec votre compte OpenRouter.', autre: '' },
  dest: { chatgpt: 'Vos messages partiront chez OpenAI.', claude: 'Vos messages partiront chez Anthropic.', openrouter: 'Vos messages partiront chez OpenRouter, puis chez le fournisseur du modèle.' },
  destAutre: nom => `Vos messages partiront chez ${nom}.`,
  destIci: 'Vos messages restent sur cet ordinateur.',
  raisons: { chatgpt: 'Connectez-vous d’abord.', claude: 'Donnez une clé valide d’abord.', openrouter: 'Connectez-vous d’abord.', autre: 'Donnez l’adresse et le nom du modèle d’abord.' },
  seConnecter: 'Se connecter',
  connexionEnCours: 'La connexion se finit dans votre navigateur.',
  rouvrir: 'Rouvrir la page',
  annuler: 'Annuler',
  connecte: compte => (compte ? `Connecté : ${compte}` : 'Connecté'),
  deconnecter: 'Se déconnecter',
  cle: 'Clé',
  cleFacultative: 'Facultative pour un serveur sur cet ordinateur',
  cleVerifiee: 'Vérification…',
  cleRefusee: 'Cette clé est refusée.',
  console: 'Ouvrir la Console',
  service: 'Service',
  nomModele: 'Nom exact du modèle',
  adresse: 'Adresse',
  voit: 'Il voit les images',
  // Déjà installé.
  nomme: version => (version ? `Moodix ${version}` : 'Moodix'),
  remplace: version => `Vous avez la version ${version}. Tout ce que vous avez fait reste.`,
  deja: 'Cette version est déjà installée.',
  plusRecente: porte => `Cet installeur est plus ancien (${porte}) : il ne change rien.`,
  majCoupee: 'La mise à jour n’est pas finie',
  majCoupeeDetail: 'Moodix marche toujours, dans sa version d’avant.',
  resteDetail: quoi => `Il reste ${quoi}.`,
  terminer: 'Terminer',
  mettreAJour: 'Mettre à jour',
  reparer: 'Réparer',
  desinstaller: 'Désinstaller',
  miseAJour: 'Mise à jour',
  verification: 'Vérification des fichiers',
  seFerme: 'Moodix se ferme. Tout est gardé.',
  occupe: 'Une création ou une réponse est en cours',
  occupeDetail: 'La suite se fera toute seule dès qu’elle sera finie.',
  muet: 'Moodix ne répond pas',
  muetDetail: 'Fermez-le : la suite se fera toute seule.',
  aJour: version => `Moodix ${version} est installé`,
  seRouvre: 'Moodix se rouvre.',
  repare: 'Moodix est réparé',
  repareRien: 'Tous ses fichiers étaient bons.',
  repareRemis: n => `${pluriel(n, 'fichier')} ${n > 1 ? 'remis' : 'remis'} en place.`,
  // Désinstaller.
  desinstallerTitre: 'Désinstaller Moodix',
  toutReste: 'Vos conversations, vos créations et vos modèles restent.',
  perdu: quoi => `Supprimés pour de bon : ${quoi.toLowerCase()}.`,
  aussiDonnees: 'Supprimer aussi mes conversations et mes créations',
  aussiModeles: 'Supprimer aussi mes modèles',
  modelesAVous: 'Un dossier à vous : Moodix n’y touche pas.',
  desinstallation: 'Désinstallation',
  desinstalle: 'Moodix est désinstallé',
  gardees: dossier => `Ce que vous avez fait est gardé dans ${dossier}.`,
  restes: n => `${pluriel(n, 'fichier')} n’${n > 1 ? 'ont' : 'a'} pas pu être retiré${n > 1 ? 's' : ''}.`,
  // Un échec : ce qui s'est passé, puis ce qui est gardé.
  echecs: {
    installer: ['Moodix n’a pas pu s’installer', 'Rien de ce que vous aviez n’a changé.'],
    'mettre-a-jour': ['La mise à jour n’a pas pu se faire', 'Moodix marche toujours, dans sa version d’avant. Rien n’est perdu.'],
    reparer: ['Moodix n’a pas pu être réparé', 'Vos conversations et vos créations sont intactes.'],
    desinstaller: ['Moodix n’a pas pu être désinstallé', 'Vos conversations et vos créations sont intactes.'],
    ouvrir: ['Moodix ne s’ouvre pas', 'Vos conversations et vos créations sont intactes.'],
    moteur: ['Ce fichier ne convient pas', ''],
  },
  // Linux.
  webkitTitre: 'Il manque WebKitGTK',
  webkitDetail: 'Moodix en a besoin pour ouvrir sa fenêtre. Lancez cette commande dans un terminal, puis réessayez.',
  copier: 'Copier',
  copie: 'Copié',
  reduire: 'Réduire',
};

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
