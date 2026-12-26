//! Les erreurs dites à l'utilisateur : un code (liste fermée), un statut HTTP, et la phrase française
//! rangée à part (`textes/fr.toml`, lue par `textes`). Le code voyage avec la réponse (`"code"`), la page
//! lit `"error"` comme avant.

use std::fmt;

use serde_json::{Map, Value, json};

/// Déclare la liste fermée des codes : le nom Rust, la clé du fichier des textes, le statut HTTP habituel.
macro_rules! codes {
    ($($nom:ident => $cle:literal, $statut:literal;)*) => {
        /// Ce qui s'est passé, sans les mots : la phrase est dans `textes/fr.toml`, sous `cle()`.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum Code {
            $($nom,)*
        }

        impl Code {
            /// Tous les codes, pour vérifier que chacun a sa phrase.
            pub const TOUS: &'static [Code] = &[$(Code::$nom,)*];

            /// La clé de sa phrase dans le fichier des textes, et ce que la réponse dit dans `"code"`.
            pub fn cle(self) -> &'static str {
                match self {
                    $(Code::$nom => $cle,)*
                }
            }

            /// Le statut HTTP que ce code donne d'ordinaire.
            pub fn statut(self) -> u16 {
                match self {
                    $(Code::$nom => $statut,)*
                }
            }
        }
    };
}

codes! {
    // Les demandes refusées avant d'être lues (server.mjs, au début de chaque requête).
    HoteRefuse => "hote-refuse", 403;
    OrigineRefusee => "origine-refusee", 403;
    RequeteExterneRefusee => "requete-externe-refusee", 403;
    AccesRefuseRecharger => "acces-refuse-recharger", 401;
    AccesRefuse => "acces-refuse", 401;
    DemandeDUneCommande => "demande-d-une-commande", 403;
    ProgrammeInconnu => "programme-inconnu", 403;
    PageIntrouvable => "page-introuvable", 404;
    RouteIntrouvable => "route-introuvable", 404;
    MethodeNonPriseEnCharge => "methode-non-prise-en-charge", 405;
    AdresseInvalide => "adresse-invalide", 400;
    // Le corps des demandes (jsonBody).
    FormatJsonAttendu => "format-json-attendu", 415;
    RequeteTropLourdeConseil => "requete-trop-lourde-conseil", 413;
    RequeteTropLourde => "requete-trop-lourde", 413;
    JsonInvalide => "json-invalide", 400;
    ObjetJsonAttendu => "objet-json-attendu", 400;
    // L'application, son arrêt et son instance.
    ApplicationFermeture => "application-fermeture", 409;
    // La raison donnée au système pendant qu'une création le retient éveillé (`powercfg /requests`).
    VeilleRaison => "veille-raison", 200;
    InstanceChangee => "instance-changee", 409;
    OperationEnCoursRelance => "operation-en-cours-relance", 409;
    OperationEnCours => "operation-en-cours", 409;
    ConversationPasFinieDeplacer => "conversation-pas-finie-deplacer", 409;
    ProjetPasFiniSupprimer => "projet-pas-fini-supprimer", 409;
    InstanceDejaOuverte => "instance-deja-ouverte", 409;
    PortOccupe => "port-occupe", 409;
    DossierPageIntrouvable => "dossier-page-introuvable", 500;
    // Le programme unique (étape 8) : la fenêtre qui conduit le serveur, la relance, le lanceur.
    DejaControlee => "deja-controlee", 409;
    RelanceOccupee => "relance-occupee", 409;
    RienARecharger => "rien-a-recharger", 409;
    LlamaAvantRelance => "llama-avant-relance", 409;
    PortAutreService => "port-autre-service", 409;
    PortSansReponse => "port-sans-reponse", 409;
    AxolitheAutreDossier => "axolithe-autre-dossier", 409;
    AncienneInstanceOuverte => "ancienne-instance-ouverte", 409;
    TerminerAvantRelance => "terminer-avant-relance", 409;
    InstanceChangeePendantRelance => "instance-changee-pendant-relance", 409;
    AutreInstancePendantRelance => "autre-instance-pendant-relance", 409;
    RelanceRefusee => "relance-refusee", 409;
    AncienneInstanceSeFerme => "ancienne-instance-se-ferme", 409;
    DemarrageNonConfirme => "demarrage-non-confirme", 500;
    ServeurArreteAuLancement => "serveur-arrete-au-lancement", 500;
    AxolitheNaPasPuDemarrer => "axolithe-n-a-pas-pu-demarrer", 500;
    ServeurArrete => "serveur-arrete", 500;
    ControlePerdu => "controle-perdu", 500;
    SansFenetre => "sans-fenetre", 500;
    DossierDonneesInaccessible => "dossier-donnees-inaccessible", 500;
    // La base des fiches.
    BaseIllisible => "base-illisible", 500;
    BaseTropRecente => "base-trop-recente", 500;
    SauvegardeBaseImpossible => "sauvegarde-base-impossible", 500;
    BaseDisquePlein => "base-disque-plein", 507;
    // La machine (axolithe-machine) : choisir un fichier, ouvrir un dossier ou un lien, le raccourci du Bureau.
    TypeDeFichierInvalide => "type-de-fichier-invalide", 400;
    CheminInitialInvalide => "chemin-initial-invalide", 400;
    ReponseSelecteurTropLongue => "reponse-selecteur-trop-longue", 400;
    SelecteurEchoue => "selecteur-echoue", 400;
    AucunSelecteur => "aucun-selecteur", 503;
    SelecteurIndisponible => "selecteur-indisponible", 503;
    FichierSelectionneInvalide => "fichier-selectionne-invalide", 400;
    SelectionnezGguf => "selectionnez-gguf", 400;
    SelectionnezSafetensors => "selectionnez-safetensors", 400;
    SelectionnezJson => "selectionnez-json", 400;
    SelectionnezExe => "selectionnez-exe", 400;
    ChoixFichierEnCours => "choix-fichier-en-cours", 409;
    ArretezLeModele => "arretez-le-modele", 409;
    AucunDossierAOuvrir => "aucun-dossier-a-ouvrir", 400;
    DossierNonOuvrable => "dossier-non-ouvrable", 400;
    DossierAbsent => "dossier-absent", 404;
    DossierModelesIntrouvable => "dossier-modeles-introuvable", 409;
    CheminNonOuvrable => "chemin-non-ouvrable", 400;
    CheminIntrouvable => "chemin-introuvable", 404;
    CheminAmbigu => "chemin-ambigu", 409;
    LienNonOuvrable => "lien-non-ouvrable", 400;
    RaccourciEchoue => "raccourci-echoue", 502;
    // Les conversations (lib/history.mjs, lib/native-messages.mjs, lib/global-context.mjs).
    ConversationIdInvalide => "conversation-id-invalide", 400;
    ConversationTropLourde => "conversation-trop-lourde", 413;
    HistoriqueInvalide => "historique-invalide", 400;
    TexteHistoriqueInvalide => "texte-historique-invalide", 400;
    RoleHistoriqueInvalide => "role-historique-invalide", 400;
    ImagesHistoriqueInvalides => "images-historique-invalides", 400;
    ContenuHistoriqueInvalide => "contenu-historique-invalide", 400;
    AppelIdInvalide => "appel-id-invalide", 400;
    AppelInvalide => "appel-invalide", 400;
    ParametresAppelInvalides => "parametres-appel-invalides", 400;
    EtatConversationInvalide => "etat-conversation-invalide", 400;
    ConsignesTropLongues => "consignes-trop-longues", 400;
    ConversationIntrouvable => "conversation-introuvable", 404;
    ConversationOuImageIntrouvable => "conversation-ou-image-introuvable", 404;
    ConversationPerimee => "conversation-perimee", 409;
    NomConversationInvalide => "nom-conversation-invalide", 400;
    OriginalJointIntrouvable => "original-joint-introuvable", 400;
    OriginalJointManquant => "original-joint-manquant", 409;
    ImageJointeTropLourde => "image-jointe-trop-lourde", 413;
    ImageJointeType => "image-jointe-type", 400;
    ImageJointeInvalide => "image-jointe-invalide", 400;
    ImageJointeIntrouvable => "image-jointe-introuvable", 404;
    CheminImageHistoriqueInvalide => "chemin-image-historique-invalide", 400;
    ImageEnregistreeEndommagee => "image-enregistree-endommagee", 400;
    ApercuIntrouvable => "apercu-introuvable", 404;
    ApercuEndommage => "apercu-endommage", 400;
    // Les versions des maquettes montrées par l'outil `preview` (axolithe_store::apercus).
    ApercuVersionIntrouvable => "apercu-version-introuvable", 404;
    ApercuFichierTropLourd => "apercu-fichier-trop-lourd", 413;
    ApercuNonReecrit => "apercu-non-reecrit", 409;
    AccordConversationsTitre => "accord-conversations-titre", 403;
    AccordConversationsPourquoi => "accord-conversations-pourquoi", 403;
    AccordConversationsToujours => "accord-conversations-toujours", 403;
    ApercuSansPage => "apercu-sans-page", 409;
    ApercuCachee => "apercu-cachee", 409;
    ApercuSansReponse => "apercu-sans-reponse", 504;
    ApercuArrete => "apercu-arrete", 409;
    ApercuPartie => "apercu-partie", 409;
    PlusDansLaCorbeille => "plus-dans-la-corbeille", 404;
    HistoriqueDesactive => "historique-desactive", 403;
    ConfirmerSuppressionConversation => "confirmer-suppression-conversation", 400;
    AttendreAvantSuppressionConversation => "attendre-avant-suppression-conversation", 409;
    ConversationAvecContenu => "conversation-avec-contenu", 409;
    ConfirmerEffacementConversation => "confirmer-effacement-conversation", 400;
    ConfirmerSuppressionHistorique => "confirmer-suppression-historique", 400;
    AttendreAvantSuppressionHistorique => "attendre-avant-suppression-historique", 409;
    AttendreFinGeneration => "attendre-fin-generation", 409;
    ApplicationOccupee => "application-occupee", 409;
    // Les projets (lib/projects.mjs).
    ProjetInvalide => "projet-invalide", 400;
    NomProjetInvalide => "nom-projet-invalide", 400;
    ProjetIntrouvable => "projet-introuvable", 404;
    LimiteProjets => "limite-projets", 400;
    ProjetConversationsGarde => "projet-conversations-garde", 400;
    SansProjetGarde => "sans-projet-garde", 400;
    ConfirmerSuppressionProjet => "confirmer-suppression-projet", 400;
    // Les prises (lib/gallery.mjs, lib/takes.mjs, lib/generated-media.mjs).
    GalerieIdInvalide => "galerie-id-invalide", 400;
    GalerieEntreeInvalide => "galerie-entree-invalide", 400;
    GalerieTexteInvalide => "galerie-texte-invalide", 400;
    GalerieMetadonneesProfondes => "galerie-metadonnees-profondes", 400;
    GalerieImagesSeparees => "galerie-images-separees", 400;
    GalerieMetadonneesLourdes => "galerie-metadonnees-lourdes", 400;
    SourceSortieInvalide => "source-sortie-invalide", 400;
    CheminSortieInvalide => "chemin-sortie-invalide", 400;
    AdresseComfyInvalide => "adresse-comfy-invalide", 400;
    CopieAnalyseInvalide => "copie-analyse-invalide", 400;
    ContenuCopieAnalyseInvalide => "contenu-copie-analyse-invalide", 400;
    TypeMediaInvalide => "type-media-invalide", 400;
    FournisseurInvalide => "fournisseur-invalide", 400;
    WorkflowGalerieInvalide => "workflow-galerie-invalide", 400;
    ParametresGalerieInvalides => "parametres-galerie-invalides", 400;
    DateGalerieInvalide => "date-galerie-invalide", 400;
    SortiesGalerieInvalides => "sorties-galerie-invalides", 400;
    NumeroPriseInvalide => "numero-prise-invalide", 400;
    ResolutionInvalide => "resolution-invalide", 400;
    ImagesAnalyseVideoInvalides => "images-analyse-video-invalides", 400;
    HorodatageVideoInvalide => "horodatage-video-invalide", 400;
    EntreeIntrouvable => "entree-introuvable", 404;
    IndexSortieInvalide => "index-sortie-invalide", 400;
    SortieIntrouvable => "sortie-introuvable", 404;
    FavoriInvalide => "favori-invalide", 400;
    AvisInvalide => "avis-invalide", 400;
    PriseEffacee => "prise-effacee", 404;
    PriseDansCorbeilleConversation => "prise-dans-corbeille-conversation", 404;
    PriseDansCorbeille => "prise-dans-corbeille", 404;
    PrisePlusDansCorbeille => "prise-plus-dans-corbeille", 404;
    SortieGenereeInvalide => "sortie-generee-invalide", 400;
    FichierPriseAbsent => "fichier-prise-absent", 404;
    OriginalComfyIndisponible => "original-comfy-indisponible", 410;
    ImageIntrouvable => "image-introuvable", 404;
    OperationEnCoursCourte => "operation-en-cours-courte", 409;
    ConfirmerEffacementPrise => "confirmer-effacement-prise", 400;
    ConversationInvalide => "conversation-invalide", 400;
    ImagePngOuJpeg => "image-png-ou-jpeg", 400;
    ImageImporteeTropLourde => "image-importee-trop-lourde", 413;
    ImageImporteeIllisible => "image-importee-illisible", 400;
    // Les préférences (server.mjs, /api/preferences).
    PreferencesInvalides => "preferences-invalides", 400;
    CartesInvalides => "cartes-invalides", 400;
    ChoixHistoriqueInvalide => "choix-historique-invalide", 400;
    ReglagesInterfaceInvalides => "reglages-interface-invalides", 400;
    WatermarkInvalide => "watermark-invalide", 400;
    // La reprise de l'ancien dossier.
    RepriseSourceIntrouvable => "reprise-source-introuvable", 400;
    RepriseBaseExistante => "reprise-base-existante", 409;
    PlaceInsuffisante => "place-insuffisante", 507;
    // Les téléchargements (axolithe-net) ; les phrases de lib/model-downloads.mjs.
    TelechargementAdresseRefusee => "telechargement-adresse-refusee", 400;
    TelechargementCoupe => "telechargement-coupe", 502;
    TelechargementAccesRefuse => "telechargement-acces-refuse", 403;
    TelechargementSourceRepond => "telechargement-source-repond", 502;
    TelechargementSourceChangee => "telechargement-source-changee", 502;
    TelechargementIncomplet => "telechargement-incomplet", 502;
    TelechargementEmpreinte => "telechargement-empreinte", 502;
    TelechargementTropGros => "telechargement-trop-gros", 502;
    TelechargementArrete => "telechargement-arrete", 409;
    DisquePlein => "disque-plein", 507;
    DisqueEcriture => "disque-ecriture", 500;
    // Les médias : FFmpeg, les films assemblés, les films des prises, les sons importés, les fichiers des bobines.
    FfmpegIntrouvable => "ffmpeg-introuvable", 409;
    FfmpegSansSource => "ffmpeg-sans-source", 409;
    FfmpegTelechargement => "ffmpeg-telechargement", 409;
    FfmpegArchiveIllisible => "ffmpeg-archive-illisible", 502;
    TravailArrete => "travail-arrete", 409;
    EcritureTropLongue => "ecriture-trop-longue", 504;
    FilmInvalide => "film-invalide", 400;
    FichierDisparu => "fichier-disparu", 409;
    FichierDejaLa => "fichier-deja-la", 409;
    FichierTenu => "fichier-tenu", 409;
    FichierIllisible => "fichier-illisible", 422;
    SonSansSon => "son-sans-son", 422;
    FichierSansSon => "fichier-sans-son", 422;
    AssemblageEchoue => "assemblage-echoue", 422;
    SonNonEcrit => "son-non-ecrit", 422;
    PriseIllisible => "prise-illisible", 422;
    VideoIllisible => "video-illisible", 422;
    SonFormat => "son-format", 415;
    SonImporteRefuse => "son-importe-refuse", 422;
    SonImporteInvalide => "son-importe-invalide", 400;
    SonImporteAbsent => "son-importe-absent", 404;
    SonImporteAbime => "son-importe-abime", 500;
    FichierTropVolumineux => "fichier-trop-volumineux", 413;
    FichierVide => "fichier-vide", 400;
    BobineSansPrise => "bobine-sans-prise", 400;
    BobinePriseACreer => "bobine-prise-a-creer", 400;
    BobinePrisesACreer => "bobine-prises-a-creer", 400;
    BobinePriseDisparue => "bobine-prise-disparue", 409;
    BobineObjet3d => "bobine-objet-3d", 409;
    BobineSonImporteAbsent => "bobine-son-importe-absent", 409;
    BobineConversationInvalide => "bobine-conversation-invalide", 400;
    BobineTropDeNoms => "bobine-trop-de-noms", 409;
    BobineTravailPlein => "bobine-travail-plein", 409;
    BobineRienDeCree => "bobine-rien-de-cree", 400;
    BobineAucunDossierPrises => "bobine-aucun-dossier-prises", 409;
    BobineAucunDossier => "bobine-aucun-dossier", 409;
    BobineFichiersNonEcrits => "bobine-fichiers-non-ecrits", 500;
    ImagesIntrouvables => "images-introuvables", 404;
    PriseSansFilm => "prise-sans-film", 404;
    FilmNonGarde => "film-non-garde", 500;
    AucunFichierATelecharger => "aucun-fichier-a-telecharger", 404;
    ArchiveTropLourde => "archive-trop-lourde", 413;
    TropDePrisesATelecharger => "trop-de-prises-a-telecharger", 413;
    ArchivePartie => "archive-partie", 404;
    // Le moteur Python des créations (axolithe-engines::python) ; les phrases de lib/generation-worker.mjs.
    PythonNeRepondPas => "python-ne-repond-pas", 503;
    PythonIndisponible => "python-indisponible", 503;
    PythonIntrouvable => "python-introuvable", 503;
    PythonFerme => "python-ferme", 503;
    PythonReponseTropLongue => "python-reponse-trop-longue", 503;
    PythonJsonInvalide => "python-json-invalide", 503;
    PythonProtocoleIncompatible => "python-protocole-incompatible", 503;
    PythonDemarrageNonConfirme => "python-demarrage-non-confirme", 503;
    PythonDit => "python-dit", 503;
    PythonReponseInvalide => "python-reponse-invalide", 503;
    PythonArrete => "python-arrete", 503;
    PythonMoteurIndisponible => "python-moteur-indisponible", 503;
    PythonOccupe => "python-occupe", 503;
    GenerationArretee => "generation-arretee", 503;
    OperationAnnulee => "operation-annulee", 503;
    PythonDelaiDepasse => "python-delai-depasse", 503;
    LiberationNonConfirmee => "liberation-non-confirmee", 503;
    DechargementNonConfirme => "dechargement-non-confirme", 503;
    MoteurGenerationFerme => "moteur-generation-ferme", 503;
    // Son environnement (lib/python-environment.mjs), et ce qui le rend impossible ici.
    EnvironnementFerme => "environnement-ferme", 503;
    EnvironnementHeureDepassee => "environnement-heure-depassee", 503;
    GenerationNativePlateforme => "generation-native-plateforme", 503;
    EnvironnementTelechargementRefuse => "environnement-telechargement-refuse", 502;
    InstallateurPythonTropVolumineux => "installateur-python-trop-volumineux", 502;
    InstallateurPythonEmpreinte => "installateur-python-empreinte", 502;
    InstallateurPythonIncoherent => "installateur-python-incoherent", 500;
    FichierEnvironnementNonSur => "fichier-environnement-non-sur", 500;
    DossierNonSur => "dossier-non-sur", 500;
    PreparationPythonInterrompue => "preparation-python-interrompue", 503;
    CreationLocaleMac => "creation-locale-mac", 503;
    CreationLocaleSansNvidia => "creation-locale-sans-nvidia", 503;
    CreationLocaleProcesseur => "creation-locale-processeur", 503;
    CreationLocaleCarteAncienne => "creation-locale-carte-ancienne", 503;
    CreationLocalePiloteAncien => "creation-locale-pilote-ancien", 503;
    // Une création que la carte n'a pas pu faire, dite dans les mots de l'utilisateur (lib/generation-failure.mjs).
    CarteSansMemoire => "carte-sans-memoire", 503;
    CarteSansMemoireSuite => "carte-sans-memoire-suite", 503;
    // Les téléchargements des modèles (lib/model-downloads.mjs, routes /api/downloads).
    TelechargementEnCours => "telechargement-en-cours", 409;
    TelechargementSeulementFournis => "telechargement-seulement-fournis", 400;
    TelechargementRienAFaire => "telechargement-rien-a-faire", 400;
    TelechargementSansSource => "telechargement-sans-source", 400;
    TelechargementMoteurPasPrepare => "telechargement-moteur-pas-prepare", 502;
    TelechargementLicenceAConfirmer => "telechargement-licence-a-confirmer", 409;
    TelechargementCompteHuggingFace => "telechargement-compte-hugging-face", 403;
    TelechargementConversionIndisponible => "telechargement-conversion-indisponible", 409;
    TelechargementFichierQuiNeConvientPas => "telechargement-fichier-qui-ne-convient-pas", 409;
    TelechargementPlace => "telechargement-place", 507;
    TelechargementDejaLa => "telechargement-deja-la", 409;
    TelechargementSansDossier => "telechargement-sans-dossier", 400;
    TelechargementModeleIntrouvable => "telechargement-modele-introuvable", 404;
    JetonHuggingFaceInvalide => "jeton-hugging-face-invalide", 400;
    // Les builds officiels de llama.cpp (axolithe-models::llama).
    LlamaGithubRepond => "llama-github-repond", 502;
    LlamaSansFichier => "llama-sans-fichier", 502;
    LlamaNuitIllisible => "llama-nuit-illisible", 502;
    LlamaInstallationEnCours => "llama-installation-en-cours", 409;
    LlamaAucunePublication => "llama-aucune-publication", 400;
    LlamaArretee => "llama-arretee", 502;
    LlamaAucuneNeFonctionne => "llama-aucune-ne-fonctionne", 502;
    LlamaAnnulee => "llama-annulee", 409;
    LlamaEnUtilisation => "llama-en-utilisation", 409;
    LlamaArchiveSansProgramme => "llama-archive-sans-programme", 502;
    LlamaNeDemarrePas => "llama-ne-demarre-pas", 400;
    VisualCppNonInstalle => "visual-cpp-non-installe", 503;
    VisualCppNonTelecharge => "visual-cpp-non-telecharge", 503;
    VisualCppNonSigne => "visual-cpp-non-signe", 503;
    VisualCppARedemarrer => "visual-cpp-a-redemarrer", 503;
    VisualCppTelechargement => "visual-cpp-telechargement", 200;
    VisualCppAccord => "visual-cpp-accord", 200;
    LlamaNeVoitPasLaCarte => "llama-ne-voit-pas-la-carte", 400;
    LlamaDecompression => "llama-decompression", 502;
    LlamaBibliothequesIntrouvables => "llama-bibliotheques-introuvables", 502;
    LlamaRechercheBibliotheques => "llama-recherche-bibliotheques", 200;
    LlamaTelechargementBibliotheques => "llama-telechargement-bibliotheques", 200;
    // Le LLM conseillé pour cette carte (lib/llm-advice.mjs).
    ConseilAucun => "conseil-aucun", 404;
    ConseilLlamaTropAncien => "conseil-llama-trop-ancien", 409;
    ConseilSansCarte => "conseil-sans-carte", 400;
    // Les références d'un projet (« #ref2 »), leurs fichiers et leurs envois.
    // Les références d'un projet (« #ref2 »), leurs fichiers et leurs envois (projet invalide ou introuvable,
    // application occupée, aperçu introuvable : les codes des conversations et des projets, plus haut).
    NomFichierInvalide => "nom-fichier-invalide", 400;
    RessourceInvalide => "ressource-invalide", 400;
    NomRessourceInvalide => "nom-ressource-invalide", 400;
    CopieVisuelleInvalide => "copie-visuelle-invalide", 400;
    FichierRessourceNonSur => "fichier-ressource-non-sur", 400;
    RessourceIntrouvable => "ressource-introuvable", 404;
    OrigineRessourceInvalide => "origine-ressource-invalide", 400;
    FormatRessource => "format-ressource", 400;
    RessourceTropVolumineuseLimites => "ressource-trop-volumineuse-limites", 413;
    RessourceTropVolumineuse => "ressource-trop-volumineuse", 413;
    ContenuFormatFichier => "contenu-format-fichier", 400;
    ModificationRessourceInvalide => "modification-ressource-invalide", 400;
    DescriptionTropLongue => "description-trop-longue", 400;
    ActivationInvalide => "activation-invalide", 400;
    PreparationRessourceInvalide => "preparation-ressource-invalide", 400;
    DureeVideoInvalide => "duree-video-invalide", 400;
    ImageVideoInvalide => "image-video-invalide", 400;
    RessourceInactive => "ressource-inactive", 403;
    AttendreModifierRessource => "attendre-modifier-ressource", 409;
    AttendreSupprimerRessource => "attendre-supprimer-ressource", 409;
    // Les bobines : {etiquette} est « Prise 3 », « Son 2 », « Prise 3, photo »…
    BobineInvalide => "bobine-invalide", 400;
    BobineVersionInconnue => "bobine-version-inconnue", 400;
    BobineNom => "bobine-nom", 400;
    BobineFormatInconnu => "bobine-format-inconnu", 400;
    BobineTaille => "bobine-taille", 400;
    BobineCadence => "bobine-cadence", 400;
    BobineTropDePrises => "bobine-trop-de-prises", 400;
    BobineTropDeSons => "bobine-trop-de-sons", 400;
    BobineIdentifiantDouble => "bobine-identifiant-double", 400;
    BobineDureeInvalide => "bobine-duree-invalide", 400;
    BobinePriseInvalide => "bobine-prise-invalide", 400;
    BobineSonImporteInvalide => "bobine-son-importe-invalide", 400;
    BobineVolumeInvalide => "bobine-volume-invalide", 400;
    BobineIdentifiantInvalide => "bobine-identifiant-invalide", 400;
    BobinePhotosInvalides => "bobine-photos-invalides", 400;
    BobineNiVideoNiImage => "bobine-ni-video-ni-image", 400;
    BobineTexteACreer => "bobine-texte-a-creer", 400;
    BobineSuiteInvalide => "bobine-suite-invalide", 400;
    BobineModeleACreer => "bobine-modele-a-creer", 400;
    BobineSujetsACreer => "bobine-sujets-a-creer", 400;
    BobineReglagesACreer => "bobine-reglages-a-creer", 400;
    BobineDistributionACreer => "bobine-distribution-a-creer", 400;
    BobineACreerVideo => "bobine-a-creer-video", 400;
    BobineCadreInvalide => "bobine-cadre-invalide", 400;
    BobineRemplaceInvalide => "bobine-remplace-invalide", 400;
    BobineImageCommence => "bobine-image-commence", 400;
    BobineDureePrise => "bobine-duree-prise", 400;
    BobinePisteInconnue => "bobine-piste-inconnue", 400;
    BobineSonTropCourt => "bobine-son-trop-court", 400;
    BobineSonACreer => "bobine-son-a-creer", 400;
    BobineModeleSonACreer => "bobine-modele-son-a-creer", 400;
    BobineReglagesSonACreer => "bobine-reglages-son-a-creer", 400;
    BobineNExistePlus => "bobine-n-existe-plus", 404;
    BobineAbimee => "bobine-abimee", 400;
    BobineIllisibleGardee => "bobine-illisible-gardee", 409;
    BobineHorsCorbeille => "bobine-hors-corbeille", 404;
    ConfirmerEffacementBobine => "confirmer-effacement-bobine", 400;
    BobineMemeIdentifiant => "bobine-meme-identifiant", 409;
    BobineIntrouvable => "bobine-introuvable", 404;
    // La Distribution d'un projet (lib/distribution.mjs) : {champ} est « Nom », « Autre mot », « Image »…
    DistributionChampInvalide => "distribution-champ-invalide", 400;
    DistributionChampAEcrire => "distribution-champ-a-ecrire", 400;
    DistributionChampTropLong => "distribution-champ-trop-long", 400;
    DistributionPriseInvalide => "distribution-prise-invalide", 400;
    DistributionMembreInvalide => "distribution-membre-invalide", 400;
    DistributionNiPersonnageNiLieu => "distribution-ni-personnage-ni-lieu", 400;
    DistributionAutresMotsInvalides => "distribution-autres-mots-invalides", 400;
    DistributionTropDAutresMots => "distribution-trop-d-autres-mots", 400;
    DistributionImagesInvalides => "distribution-images-invalides", 400;
    DistributionTropDImages => "distribution-trop-d-images", 400;
    DistributionVoixInvalide => "distribution-voix-invalide", 400;
    DistributionIdentifiantInvalide => "distribution-identifiant-invalide", 400;
    DistributionMembreParti => "distribution-membre-parti", 404;
    DistributionTropDeMembres => "distribution-trop-de-membres", 400;
    DistributionMotPris => "distribution-mot-pris", 400;
    // Les vignettes des créations, faites par la page (lib/thumbnails.mjs).
    VignetteInvalide => "vignette-invalide", 400;
    VignetteJpeg => "vignette-jpeg", 400;
    VignetteTropLourde => "vignette-trop-lourde", 413;
    VignetteIntrouvable => "vignette-introuvable", 404;
    CouleursVignetteInvalides => "couleurs-vignette-invalides", 400;
    // « Vos LLM » (lib/models.mjs) et la mémoire de chacun.
    BibliothequeModelesInvalide => "bibliotheque-modeles-invalide", 400;
    CheminModeleInvalide => "chemin-modele-invalide", 400;
    CheminAbsoluGguf => "chemin-absolu-gguf", 400;
    GgufAttendu => "gguf-attendu", 400;
    GgufInvalide => "gguf-invalide", 400;
    GgufIllisible => "gguf-illisible", 400;
    MmprojPasPrincipal => "mmproj-pas-principal", 400;
    ModeleProjecteurDifferents => "modele-projecteur-differents", 400;
    NomLlmLongueur => "nom-llm-longueur", 400;
    IdentifiantModeleInvalide => "identifiant-modele-invalide", 400;
    ModeleEnregistreIntrouvable => "modele-enregistre-introuvable", 404;
    CheminsAutreLlm => "chemins-autre-llm", 409;
    BibliothequeLimitee => "bibliotheque-limitee", 400;
    TropDeModelesRetires => "trop-de-modeles-retires", 400;
    ModeleAbsentDuDossier => "modele-absent-du-dossier", 400;
    GgufPiece => "gguf-piece", 400;
    GgufClassement => "gguf-classement", 400;
    GgufAncien => "gguf-ancien", 400;
    GgufAbime => "gguf-abime", 400;
    ProjecteurAttendu => "projecteur-attendu", 400;
    ProjecteursAuChoix => "projecteurs-au-choix", 400;
    CopieDeModeleInconnue => "copie-de-modele-inconnue", 404;
    CopieDeModeleOuverte => "copie-de-modele-ouverte", 409;
    MorceauDeModeleAbsent => "morceau-de-modele-absent", 400;
    TropDeLlm => "trop-de-llm", 400;
    ReglagesLlmInvalides => "reglages-llm-invalides", 400;
    ReglagesDesLlmInvalides => "reglages-des-llm-invalides", 400;
    LlmContexteHorsBornes => "llm-contexte-hors-bornes", 400;
    LlmSortieHorsBornes => "llm-sortie-hors-bornes", 400;
    LlmReglageInconnu => "llm-reglage-inconnu", 400;
    LlmCouchesHorsBornes => "llm-couches-hors-bornes", 400;
    // Un contexte plus grand que celui que le modèle dit accepter ({max}).
    LlmHorsContexte => "llm-hors-contexte", 400;
    // La bibliothèque des modèles : familles et workflows livrés ({raison} : la phrase d'origine, en anglais).
    FamilleInvalide => "famille-invalide", 500;
    WorkflowInvalide => "workflow-invalide", 400;
    // Les créations cloud (axolithe-create::distant ; lib/cloud/) : comptes, accord, prix, plafond, envoi, suivi.
    CloudCompteInconnu => "cloud-compte-inconnu", 404;
    CloudConnecterDAbord => "cloud-connecter-d-abord", 409;
    CloudAccordNecessaire => "cloud-accord-necessaire", 400;
    CloudChoisirPlafond => "cloud-choisir-plafond", 400;
    CloudPlafondInvalide => "cloud-plafond-invalide", 400;
    CloudCleDeLaConnexion => "cloud-cle-de-la-connexion", 409;
    CloudPlusAuCatalogue => "cloud-plus-au-catalogue", 409;
    CloudAucunCompte => "cloud-aucun-compte", 409;
    CloudActiverDAbord => "cloud-activer-d-abord", 409;
    CloudImageDeVideo => "cloud-image-de-video", 400;
    CloudAucunCompteNeDonne => "cloud-aucun-compte-ne-donne", 409;
    CloudIlFautUnPrompt => "cloud-il-faut-un-prompt", 400;
    CloudRienPropose => "cloud-rien-propose", 400;
    CloudPrixNonPublie => "cloud-prix-non-publie", 400;
    CloudRegistreDeCote => "cloud-registre-de-cote", 409;
    CloudPlafondAtteintProposition => "cloud-plafond-atteint-proposition", 403;
    CloudSeChangeParSonPrompt => "cloud-se-change-par-son-prompt", 400;
    CloudPromptInvalide => "cloud-prompt-invalide", 400;
    CloudCreationEnCours => "cloud-creation-en-cours", 409;
    CloudAppelExpire => "cloud-appel-expire", 409;
    CloudAccordAChaqueFois => "cloud-accord-a-chaque-fois", 403;
    CloudAccordNeCorrespondPas => "cloud-accord-ne-correspond-pas", 403;
    CloudCreationChangee => "cloud-creation-changee", 409;
    CloudLimiteGenerations => "cloud-limite-generations", 400;
    CloudCreationsCoupees => "cloud-creations-coupees", 409;
    CloudCompteDeconnecte => "cloud-compte-deconnecte", 409;
    CloudPlafondAtteint => "cloud-plafond-atteint", 403;
    CloudPrixChange => "cloud-prix-change", 409;
    CloudPrixPlusLu => "cloud-prix-plus-lu", 409;
    CloudPlusFait => "cloud-plus-fait", 409;
    CloudPlusFaitResolution => "cloud-plus-fait-resolution", 409;
    CloudPlusFaitSansResolution => "cloud-plus-fait-sans-resolution", 409;
    CloudRienEnvoye => "cloud-rien-envoye", 400;
    CloudArreteeAvantEnvoi => "cloud-arretee-avant-envoi", 409;
    CloudImageIntrouvable => "cloud-image-introuvable", 400;
    CloudImageDUneVideo => "cloud-image-d-une-video", 400;
    CloudQueDesImages => "cloud-que-des-images", 400;
    CloudEntreeIndisponible => "cloud-entree-indisponible", 400;
    CloudFichierPerdu => "cloud-fichier-perdu", 502;
    CloudCleRefuseeSuivi => "cloud-cle-refusee-suivi", 502;
    CloudNeRepondPlus => "cloud-ne-repond-plus", 504;
    CloudPasFini => "cloud-pas-fini", 504;
    CloudVideoPlusSuivie => "cloud-video-plus-suivie", 409;
    CloudArreteeApresEnvoi => "cloud-arretee-apres-envoi", 409;
    CloudArretee => "cloud-arretee", 409;
    CloudEchec => "cloud-echec", 502;
    CloudGenreInattendu => "cloud-genre-inattendu", 502;
    CloudAucunFichier => "cloud-aucun-fichier", 502;
    CloudPlusAuRegistre => "cloud-plus-au-registre", 404;
    CloudDejaCherchee => "cloud-deja-cherchee", 409;
    CloudPlusARetrouver => "cloud-plus-a-retrouver", 409;
    CloudReconnecterPourRetrouver => "cloud-reconnecter-pour-retrouver", 409;
    CloudPasConnecte => "cloud-pas-connecte", 409;
    CloudPriseNonRangee => "cloud-prise-non-rangee", 500;
    CloudPayeeNonRangee => "cloud-payee-non-rangee", 507;
    CloudRenduUneFois => "cloud-rendu-une-fois", 409;
    CloudFichierAdresseRefusee => "cloud-fichier-adresse-refusee", 502;
    CloudPasDeTravail => "cloud-pas-de-travail", 502;
    CloudAucuneImage => "cloud-aucune-image", 502;
    // Ce que dit chaque service, en français : {service} est « OpenRouter » ou « Runware », {modele} le modèle,
    // {dit} ce que le service a répondu.
    CloudServicePeutEtreParti => "cloud-service-peut-etre-parti", 502;
    CloudServiceInjoignable => "cloud-service-injoignable", 502;
    CloudServiceRefuseReglage => "cloud-service-refuse-reglage", 400;
    CloudServiceVraiePersonne => "cloud-service-vraie-personne", 400;
    CloudServiceCleRefusee => "cloud-service-cle-refusee", 401;
    CloudRunwareCleRefusee => "cloud-runware-cle-refusee", 401;
    CloudServiceCredit => "cloud-service-credit", 402;
    CloudRunwareSolde => "cloud-runware-solde", 402;
    CloudServiceRefuseModeration => "cloud-service-refuse-moderation", 403;
    CloudRunwareRefuse => "cloud-runware-refuse", 403;
    CloudServiceTravailIntrouvable => "cloud-service-travail-introuvable", 404;
    CloudServiceRefuse => "cloud-service-refuse", 409;
    CloudServiceFichierEfface => "cloud-service-fichier-efface", 410;
    CloudServiceImageTropLourde => "cloud-service-image-trop-lourde", 413;
    CloudServiceTropDeDemandes => "cloud-service-trop-de-demandes", 429;
    CloudServiceIndisponible => "cloud-service-indisponible", 502;
    CloudVideoTempsMaximal => "cloud-video-temps-maximal", 502;
    CloudFournisseurVraiePersonne => "cloud-fournisseur-vraie-personne", 502;
    CloudFournisseurARate => "cloud-fournisseur-a-rate", 502;
    CloudRunwareARate => "cloud-runware-a-rate", 502;
    // Le texte envoyé au modèle de chat et les appels de ses outils (étape 6, axolithe-agent) : les refus dits au modèle.
    AgentConversationTaille => "agent-conversation-taille", 400;
    AgentRoleInvalide => "agent-role-invalide", 400;
    AgentMessageTropLong => "agent-message-trop-long", 400;
    AgentImageSansVision => "agent-image-sans-vision", 400;
    AgentTropDImages => "agent-trop-d-images", 400;
    AgentImagesLocalesSeulement => "agent-images-locales-seulement", 400;
    AgentImageTropLourde => "agent-image-trop-lourde", 400;
    AgentImageInvalide => "agent-image-invalide", 400;
    AgentContenuInvalide => "agent-contenu-invalide", 400;
    AgentRaisonnementTropLong => "agent-raisonnement-trop-long", 400;
    AgentResultatManquant => "agent-resultat-manquant", 400;
    AgentResultatSansAppel => "agent-resultat-sans-appel", 400;
    AgentEcrireUnMessage => "agent-ecrire-un-message", 400;
    AgentPriseEffacee => "agent-prise-effacee", 400;
    AgentPriseInconnue => "agent-prise-inconnue", 400;
    AgentAucunePrise => "agent-aucune-prise", 400;
    AgentReferenceInconnue => "agent-reference-inconnue", 400;
    AgentAucuneReference => "agent-aucune-reference", 400;
    AgentNumerosDePriseInvalides => "agent-numeros-de-prise-invalides", 400;
    AgentChoisirRessource => "agent-choisir-ressource", 400;
    AgentImagesQuiManquent => "agent-images-qui-manquent", 400;
    AgentLireUneAHuit => "agent-lire-une-a-huit", 400;
    AgentAvisInvalide => "agent-avis-invalide", 400;
    AgentAvisDejaAinsi => "agent-avis-deja-ainsi", 400;
    AgentAvisPasDemande => "agent-avis-pas-demande", 400;
    AgentRemarquesDejaRepondues => "agent-remarques-deja-repondues", 400;
    AgentRemarquesSansPrises => "agent-remarques-sans-prises", 400;
    AgentRemarquesVides => "agent-remarques-vides", 400;
    AgentChoixInvalide => "agent-choix-invalide", 400;
    AgentChoixDejaRepondu => "agent-choix-deja-repondu", 400;
    AgentChoixSansPrise => "agent-choix-sans-prise", 400;
    AgentFilmSansDemande => "agent-film-sans-demande", 400;
    AgentOutilIndisponible => "agent-outil-indisponible", 502;
    AgentReglageInvalide => "agent-reglage-invalide", 400;
    CapacitesToutesEteintes => "capacites-toutes-eteintes", 400;
    // Un message en attente (la boîte d'arrivée) : déjà parti au modèle, ou retiré.
    ArriveeDejaPartie => "arrivee-deja-partie", 409;
    ArriveeInvalide => "arrivee-invalide", 400;
    // La mémoire (axolithe-store, souvenirs) : ses gestes, et ce que la réflexion en dit.
    SouvenirIntrouvable => "souvenir-introuvable", 404;
    SouvenirRemplace => "souvenir-remplace", 409;
    SouvenirTexteInvalide => "souvenir-texte-invalide", 400;
    SouvenirPlaceInvalide => "souvenir-place-invalide", 400;
    ConfirmerToutOublier => "confirmer-tout-oublier", 400;
    UnSouvenir => "un-souvenir", 200;
    DesSouvenirs => "des-souvenirs", 200;
    SousAgentFini => "sous-agent-fini", 409;
    // La table des modèles, les choix de l'utilisateur et le garde-fou (lib/model-*.mjs).
    AgentUsageInconnu => "agent-usage-inconnu", 400;
    AgentModeleInconnu => "agent-modele-inconnu", 404;
    AgentMotsTropLongs => "agent-mots-trop-longs", 400;
    AgentModeleCloudInconnu => "agent-modele-cloud-inconnu", 400;
    AgentNeFaitPasCela => "agent-ne-fait-pas-cela", 400;
    AgentModeleSansPrix => "agent-modele-sans-prix", 400;
    AgentPersonne => "agent-personne", 400;
    // La boucle d'une demande au serveur (axolithe-boucle : sendMessage de public/app.js, /api/chat de server.mjs).
    BoucleDit => "boucle-dit", 502;
    BoucleAppelInvalide => "boucle-appel-invalide", 502;
    BoucleArgumentsTropLongs => "boucle-arguments-trop-longs", 502;
    BoucleTrameTropLourde => "boucle-trame-trop-lourde", 502;
    BoucleConnexionInterrompue => "boucle-connexion-interrompue", 502;
    BoucleErreurDuMoteur => "boucle-erreur-du-moteur", 502;
    BoucleMoteurPasPret => "boucle-moteur-pas-pret", 503;
    BoucleReponseEnCours => "boucle-reponse-en-cours", 409;
    BoucleGenerationGpu => "boucle-generation-gpu", 409;
    BoucleMoteurIllisible => "boucle-moteur-illisible", 502;
    BoucleAppelIncomplet => "boucle-appel-incomplet", 502;
    BoucleAppelCoupe => "boucle-appel-coupe", 502;
    BoucleAppelCoupeContexte => "boucle-appel-coupe-contexte", 502;
    BoucleAppelCoupePlafond => "boucle-appel-coupe-plafond", 502;
    BoucleAppelCoupeEnLigne => "boucle-appel-coupe-en-ligne", 502;
    BoucleReponseCoupee => "boucle-reponse-coupee", 502;
    BoucleReponseCoupeeContexte => "boucle-reponse-coupee-contexte", 502;
    BoucleReponseCoupeePlafond => "boucle-reponse-coupee-plafond", 502;
    BoucleReponseCoupeeEnLigne => "boucle-reponse-coupee-en-ligne", 502;
    BoucleContextePlein => "boucle-contexte-plein", 502;
    BoucleConnexionCoupee => "boucle-connexion-coupee", 502;
    BoucleErreurInattendue => "boucle-erreur-inattendue", 500;
    BoucleParametresSortie => "boucle-parametres-sortie", 502;
    BoucleParametresRessource => "boucle-parametres-ressource", 502;
    BoucleLecturesRestantes => "boucle-lectures-restantes", 400;
    BoucleConversationChangee => "boucle-conversation-changee", 409;
    BoucleModelePasDemarre => "boucle-modele-pas-demarre", 503;
    BoucleTourEnCours => "boucle-tour-en-cours", 409;
    BoucleTourIntrouvable => "boucle-tour-introuvable", 404;
    BoucleTourSansAttente => "boucle-tour-sans-attente", 409;
    BoucleDemandeInvalide => "boucle-demande-invalide", 400;
    BoucleRienARegenerer => "boucle-rien-a-regenerer", 400;
    BoucleIdentifiantDeSortie => "boucle-identifiant-de-sortie", 400;
    BoucleIndexDeSortie => "boucle-index-de-sortie", 400;
    BoucleCreationRemplacee => "boucle-creation-remplacee", 500;
    BoucleModeleInterrompu => "boucle-modele-interrompu", 503;
    // L'allègement du contexte : la ligne de son étape, et ce qui a été retiré (compaction).
    CompactionEtape => "compaction-etape", 200;
    // L'étape d'une réponse qui attend qu'une création rende la carte de son modèle de chat.
    BoucleAttendCreation => "boucle-attend-creation", 200;
    // L'étape d'une réponse qui attend sa place derrière celle d'une autre conversation (ou d'un autre sous-agent).
    BoucleAttendSonTour => "boucle-attend-son-tour", 200;
    // L'étape de plusieurs sous-agents qui travaillent ensemble, et un appel d'outil relu qui n'est plus là.
    BoucleSousAgents => "boucle-sous-agents", 200;
    AppelAbsent => "appel-absent", 404;
    // Le tableau d'une lecture (`axolithe_store::lectures`) tel que l'utilisateur l'ouvre : ses titres, et pourquoi un fichier n'est
    // pas lu, ou pas entier.
    LectureTitreFichier => "lecture-titre-fichier", 200;
    LectureTitreReponse => "lecture-titre-reponse", 200;
    LectureTitreAVerifier => "lecture-titre-a-verifier", 200;
    LectureTitreRemarque => "lecture-titre-remarque", 200;
    LecturePasEncore => "lecture-pas-encore", 200;
    LectureImage => "lecture-image", 200;
    LectureSansTexte => "lecture-sans-texte", 200;
    LectureNumerise => "lecture-numerise", 200;
    LecturePagesEnImage => "lecture-pages-en-image", 200;
    LectureTropLong => "lecture-trop-long", 200;
    LectureIntrouvable => "lecture-introuvable", 200;
    LectureProtege => "lecture-protege", 200;
    LectureLienDehors => "lecture-lien-dehors", 200;
    LectureSansReponse => "lecture-sans-reponse", 200;
    LectureRefusee => "lecture-refusee", 200;
    LectureTropLente => "lecture-trop-lente", 200;
    LectureAbime => "lecture-abime", 200;
    LectureTropGros => "lecture-trop-gros", 200;
    LectureAncienFormat => "lecture-ancien-format", 200;
    LectureBinaire => "lecture-binaire", 200;
    LectureImpossible => "lecture-impossible", 200;
    LectureReservee => "lecture-reservee", 200;
    CompactionLectures => "compaction-lectures", 200;
    CompactionImages => "compaction-images", 200;
    CompactionResultats => "compaction-resultats", 200;
    CompactionReflexions => "compaction-reflexions", 200;
    CompactionResume => "compaction-resume", 200;
    CompactGardeMessages => "compact-garde-messages", 200;
    CompactGardeMessage => "compact-garde-message", 200;
    CompactGardePlan => "compact-garde-plan", 200;
    CompactGardeEtape => "compact-garde-etape", 200;
    CompactGardeResultats => "compact-garde-resultats", 200;
    CompactGardeResultat => "compact-garde-resultat", 200;
    CompactGardeFichiers => "compact-garde-fichiers", 200;
    CompactRubriqueObjectif => "compact-rubrique-objectif", 200;
    CompactRubriqueAppris => "compact-rubrique-appris", 200;
    CompactRubriqueDecisions => "compact-rubrique-decisions", 200;
    CompactRubriqueEssais => "compact-rubrique-essais", 200;
    CompactRubriqueEtat => "compact-rubrique-etat", 200;
    CompactRubriqueSuite => "compact-rubrique-suite", 200;
    CompactionImpossible => "compaction-impossible", 409;
    // Le catalogue des workflows (lib/native-workflows.mjs) : un réglage refusé, dit sous le nom que Paramètres › Modèles lui donne.
    ReglageTexteAttendu => "reglage-texte-attendu", 400;
    ReglageTexteVide => "reglage-texte-vide", 400;
    ReglageTexteTropLong => "reglage-texte-trop-long", 400;
    ReglageOuiOuNon => "reglage-oui-ou-non", 400;
    ReglageNombreEntier => "reglage-nombre-entier", 400;
    ReglageNombre => "reglage-nombre", 400;
    ReglagePlusDeEtAuPlus => "reglage-plus-de-et-au-plus", 400;
    ReglagePlusDe => "reglage-plus-de", 400;
    ReglageEntre => "reglage-entre", 400;
    ReglageAuMoins => "reglage-au-moins", 400;
    ReglageAuPlus => "reglage-au-plus", 400;
    ReglageMultiple => "reglage-multiple", 400;
    ReglageUneDesValeurs => "reglage-une-des-valeurs", 400;
    ReglageValeurAutorisee => "reglage-valeur-autorisee", 400;
    ReglageTire => "reglage-tire", 400;
    ReglageFixe => "reglage-fixe", 400;
    ReglageSansValeur => "reglage-sans-valeur", 400;
    PromptFixe => "prompt-fixe", 400;
    LargeurEtHauteur => "largeur-et-hauteur", 400;
    BrouillonBloque => "brouillon-bloque", 400;
    WorkflowBrouillon => "workflow-brouillon", 400;
    WorkflowNonPropose => "workflow-non-propose", 400;
    AucunFichierPour => "aucun-fichier-pour", 400;
    FichierIntrouvablePour => "fichier-introuvable-pour", 400;
    FichierIncompatiblePour => "fichier-incompatible-pour", 400;
    FichierFixe => "fichier-fixe", 400;
    AucunFichierParDefaut => "aucun-fichier-par-defaut", 400;
    FichierNonAutorise => "fichier-non-autorise", 400;
    LoraNonActive => "lora-non-active", 400;
    LoraNecessaire => "lora-necessaire", 400;
    ContinuationTaille => "continuation-taille", 400;
    ContinuationGardeTaille => "continuation-garde-taille", 400;
    VideoPrendForme => "video-prend-forme", 400;
    EntreeObligatoire => "entree-obligatoire", 400;
    EtatWorkflowsIllisible => "etat-workflows-illisible", 400;
    SeulModeleFourniRetabli => "seul-modele-fourni-retabli", 400;
    BrouillonImporteAVerifier => "brouillon-importe-a-verifier", 400;
    MoteurIndisponibleFamille => "moteur-indisponible-famille", 400;
    // Le registre des fichiers des modèles (lib/generation-assets.mjs) ; {raison} : la phrase d'origine, en anglais.
    FichierModeleInvalide => "fichier-modele-invalide", 400;
    StructureInattendue => "structure-inattendue", 400;
    TokenizerChoisir => "tokenizer-choisir", 400;
    TokenizerSansConfig => "tokenizer-sans-config", 400;
    TokenizerSansVocabulaire => "tokenizer-sans-vocabulaire", 400;
    TokenizerVide => "tokenizer-vide", 400;
    TokenizerIncompatible => "tokenizer-incompatible", 400;
    TokenizerSepareInutile => "tokenizer-separe-inutile", 400;
    ModeleChoisirDossier => "modele-choisir-dossier", 400;
    ModeleIncomplet => "modele-incomplet", 400;
    ModeleSansPipeline => "modele-sans-pipeline", 400;
    ModeleAutrePipeline => "modele-autre-pipeline", 400;
    DossierInattendu => "dossier-inattendu", 400;
    // Les réglages gardés par le Studio pour chaque modèle (lib/studio-presets.mjs) et ses styles.
    ReglagesInvalides => "reglages-invalides", 400;
    DureeInvalide => "duree-invalide", 400;
    FormatInvalide => "format-invalide", 400;
    TailleInvalide => "taille-invalide", 400;
    SeedInvalide => "seed-invalide", 400;
    LorasInvalides => "loras-invalides", 400;
    DebruitageInvalide => "debruitage-invalide", 400;
    ModeleInvalide => "modele-invalide", 400;
    StylesInvalides => "styles-invalides", 400;
    StyleInvalide => "style-invalide", 400;
    BobineExporte => "bobine-exporte", 409;
    // Les versions d'un modèle (lib/model-versions.mjs) et les réglages de la génération (lib/generation-service.mjs).
    VersionAucune => "version-aucune", 400;
    VersionAbsente => "version-absente", 404;
    VersionGguf => "version-gguf", 409;
    ConversionEnCours => "conversion-en-cours", 409;
    ConversionInutile => "conversion-inutile", 409;
    ConversionDejaFaite => "conversion-deja-faite", 409;
    ConversionPlace => "conversion-place", 507;
    ConversionSansMoteur => "conversion-sans-moteur", 409;
    ConversionRatee => "conversion-ratee", 500;
    VersionIllisible => "version-illisible", 400;
    VersionInvalide => "version-invalide", 400;
    ModeleNonFourni => "modele-non-fourni", 404;
    ParametresGenerationInvalides => "parametres-generation-invalides", 400;
    CheminGenerationInvalide => "chemin-generation-invalide", 400;
    CheminAbsoluRequis => "chemin-absolu-requis", 400;
    FichierApparu => "fichier-apparu", 409;
    ConfigurationGenerationIllisible => "configuration-generation-illisible", 500;
    WorkflowsLivresNonVerifies => "workflows-livres-non-verifies", 500;
    MoteurPythonIndisponible => "moteur-python-indisponible", 503;
    GenerationLocaleCoupee => "generation-locale-coupee", 409;
    MoteurGenerationInstalle => "moteur-generation-installe", 409;
    MoteurGenerationDemarre => "moteur-generation-demarre", 409;
    MoteurGenerationPasInstalle => "moteur-generation-pas-installe", 409;
    MoteurGenerationArrete => "moteur-generation-arrete", 409;
    // Le workflow d'un appel de verbe (lib/tool-catalog.mjs, `route`) : les refus dits au modèle et à l'utilisateur.
    OutilGenerationInconnu => "outil-generation-inconnu", 400;
    VerbeALaMain => "verbe-a-la-main", 400;
    RoleRequis => "role-requis", 400;
    RoleListeOuSource => "role-liste-ou-source", 400;
    SourceUneSeule => "source-une-seule", 400;
    SourceDuMauvaisGenre => "source-du-mauvais-genre", 400;
    SourceConversation => "source-conversation", 400;
    WorkflowNeFaitPas => "workflow-ne-fait-pas", 400;
    ChoisirModeleProposition => "choisir-modele-proposition", 400;
    AucuneImagePartDUneImage => "aucune-image-part-d-une-image", 400;
    AucuneReferenceSeule => "aucune-reference-seule", 400;
    SuitePartDUneVideo => "suite-part-d-une-video", 400;
    AucunModeleVideoNePrend => "aucun-modele-video-ne-prend", 400;
    ModeleVideoSansEntree => "modele-video-sans-entree", 400;
    AucunModeleVideoEnsemble => "aucun-modele-video-ensemble", 400;
    AucunWorkflowPourCesEntrees => "aucun-workflow-pour-ces-entrees", 400;
    DureeDeLAppelInvalide => "duree-de-l-appel-invalide", 400;
    FormatDeLAppelInvalide => "format-de-l-appel-invalide", 400;
    GraineInvalide => "graine-invalide", 400;
    ArgumentRefuse => "argument-refuse", 400;
    WorkflowNeProlongePas => "workflow-ne-prolonge-pas", 400;
    // Le modèle de chat local et ses llama-server (axolithe-engines::llama, lib/engine.mjs).
    MoteurConfigurationInvalide => "moteur-configuration-invalide", 400;
    MoteurCheminInvalide => "moteur-chemin-invalide", 400;
    MoteurContexteInvalide => "moteur-contexte-invalide", 400;
    MoteurSortieInvalide => "moteur-sortie-invalide", 400;
    MoteurCouchesInvalides => "moteur-couches-invalides", 400;
    MoteurCheminAbsolu => "moteur-chemin-absolu", 400;
    MoteurNonExecutable => "moteur-non-executable", 400;
    MoteurFichierIntrouvable => "moteur-fichier-introuvable", 400;
    MoteurGgufAttendu => "moteur-gguf-attendu", 400;
    MoteurGgufInvalide => "moteur-gguf-invalide", 400;
    MoteurPasLlamaServerRepond => "moteur-pas-llama-server-repond", 400;
    MoteurPasLlamaServerMuet => "moteur-pas-llama-server-muet", 400;
    MoteurDejaDemarre => "moteur-deja-demarre", 409;
    MoteurExeWindows => "moteur-exe-windows", 400;
    MoteurProjecteurIdentique => "moteur-projecteur-identique", 400;
    MoteurDemarrageInterrompu => "moteur-demarrage-interrompu", 400;
    MoteurRefus => "moteur-refus", 400;
    MoteurArchitectureInconnue => "moteur-architecture-inconnue", 400;
    MoteurDecoupageInconnu => "moteur-decoupage-inconnu", 400;
    MoteurLectureEchouee => "moteur-lecture-echouee", 400;
    MoteurNeLitPas => "moteur-ne-lit-pas", 400;
    MoteurSansCarte => "moteur-sans-carte", 400;
    MoteurSansCarteBibliotheques => "moteur-sans-carte-bibliotheques", 400;
    MoteurAutreBuild => "moteur-autre-build", 400;
    MoteurEnPartieSurLeProcesseur => "moteur-en-partie-sur-le-processeur", 400;
    MoteurTropGrosProcesseur => "moteur-trop-gros-processeur", 400;
    MoteurConversationEnVive => "moteur-conversation-en-vive", 400;
    MoteurContextePropose => "moteur-contexte-propose", 400;
    MoteurSansGabarit => "moteur-sans-gabarit", 400;
    MoteurCartePleine => "moteur-carte-pleine", 400;
    MoteurCartePleineCouches => "moteur-carte-pleine-couches", 400;
    MoteurCarteOccupee => "moteur-carte-occupee", 400;
    MoteurMtpAbsent => "moteur-mtp-absent", 400;
    MoteurMtpInconnu => "moteur-mtp-inconnu", 400;
    MoteurMtpSansPlace => "moteur-mtp-sans-place", 400;
    MoteurMtpRefuse => "moteur-mtp-refuse", 400;
    MoteurDit => "moteur-dit", 400;
    MoteurLeVotre => "moteur-le-votre", 400;
    MoteurPasSurLeProcesseur => "moteur-pas-sur-le-processeur", 400;
    MoteurBibliothequesEnTelechargement => "moteur-bibliotheques-en-telechargement", 200;
    MoteurBibliothequesTelechargees => "moteur-bibliotheques-telechargees", 200;
    MoteurLancementImpossible => "moteur-lancement-impossible", 500;
    MoteurChargementTropLong => "moteur-chargement-trop-long", 500;
    MoteurMemoireManque => "moteur-memoire-manque", 500;
    MoteurMemoireCarte => "moteur-memoire-carte", 500;
    MoteurMemoireCarteAutre => "moteur-memoire-carte-autre", 500;
    MoteurMemoireCouches => "moteur-memoire-couches", 500;
    MoteurErreurDeCarte => "moteur-erreur-de-carte", 500;
    MoteurArrete => "moteur-arrete", 500;
    MoteurGenerationGpu => "moteur-generation-gpu", 409;
    MoteurChoixEnCours => "moteur-choix-en-cours", 409;
    MoteurChangementModele => "moteur-changement-modele", 409;
    MoteurAnnulerGeneration => "moteur-annuler-generation", 409;
    MoteurArreterAvantConfig => "moteur-arreter-avant-config", 409;
    MoteurArreterAvantReglages => "moteur-arreter-avant-reglages", 409;
    MemoireCreation => "memoire-creation", 409;
    MemoireReponse => "memoire-reponse", 409;
    MemoireBobine => "memoire-bobine", 409;
    MemoireModeleChange => "memoire-modele-change", 409;
    LlamaResteOccupe => "llama-reste-occupe", 409;
    LlamaApplicationFermee => "llama-application-fermee", 409;
    LlamaFermeePendantChargement => "llama-fermee-pendant-chargement", 409;
    LlamaModelePasCharge => "llama-modele-pas-charge", 500;
    LlamaNeDemarrePasAvecModele => "llama-ne-demarre-pas-avec-modele", 500;
    // La dictée (lib/dictation.mjs).
    DicteeIndisponible => "dictee-indisponible", 409;
    DicteeFermeture => "dictee-fermeture", 409;
    DicteeSonInvalide => "dictee-son-invalide", 415;
    DicteeDejaTelechargee => "dictee-deja-telechargee", 409;
    DicteeArreterTelechargement => "dictee-arreter-telechargement", 409;
    DicteeMoteurArrete => "dictee-moteur-arrete", 502;
    DicteePasDemarreDit => "dictee-pas-demarre-dit", 502;
    DicteePasDemarre => "dictee-pas-demarre", 502;
    DicteeTropLongue => "dictee-trop-longue", 413;
    DicteeDelai => "dictee-delai", 504;
    DicteeNeRepondPas => "dictee-ne-repond-pas", 502;
    DicteeSonNonEcrit => "dictee-son-non-ecrit", 502;
    // La voix (lib/voice.mjs, lib/voice-routes.mjs).
    VoixIndisponible => "voix-indisponible", 409;
    VoixSansMoteur => "voix-sans-moteur", 409;
    VoixCarteOccupee => "voix-carte-occupee", 409;
    VoixFermeture => "voix-fermeture", 409;
    VoixSonIllisible => "voix-son-illisible", 415;
    VoixAccord => "voix-accord", 400;
    VoixEnregistrementLourd => "voix-enregistrement-lourd", 413;
    VoixDuree => "voix-duree", 400;
    VoixEnregistrementInconnu => "voix-enregistrement-inconnu", 404;
    VoixEnregistrementParti => "voix-enregistrement-parti", 404;
    VoixInconnue => "voix-inconnue", 400;
    VoixRepliqueVide => "voix-replique-vide", 400;
    VoixRepliqueLongue => "voix-replique-longue", 400;
    VoixLangue => "voix-langue", 400;
    VoixGraine => "voix-graine", 400;
    VoixConversationInvalide => "voix-conversation-invalide", 400;
    VoixDelai => "voix-delai", 504;
    VoixNeRepondPas => "voix-ne-repond-pas", 502;
    VoixRepliqueNonDite => "voix-replique-non-dite", 502;
    VoixSansSon => "voix-sans-son", 502;
    VoixMoteurArrete => "voix-moteur-arrete", 502;
    VoixPasDemarreDit => "voix-pas-demarre-dit", 502;
    VoixPasDemarre => "voix-pas-demarre", 502;
    VoixSonConversationInvalide => "voix-son-conversation-invalide", 400;
    VoixSonLourd => "voix-son-lourd", 413;
    VoixRepliqueWav => "voix-replique-wav", 415;
    VoixSonVide => "voix-son-vide", 400;
    VoixPersonnageParti => "voix-personnage-parti", 404;
    VoixPersonnageSansVoix => "voix-personnage-sans-voix", 400;
    // La création (axolithe-create, lib/tool-runtime.mjs) : proposer, réviser, accepter, suivre, ranger.
    AppelExpire => "appel-expire", 409;
    AucuneLiberationAReprendre => "aucune-liberation-a-reprendre", 409;
    AutorisationNecessaire => "autorisation-necessaire", 403;
    BrouillonEntrees => "brouillon-entrees", 400;
    BrouillonInvalide => "brouillon-invalide", 400;
    BrouillonPasRepris => "brouillon-pas-repris", 400;
    CadenceDeLaSuite => "cadence-de-la-suite", 400;
    CameraMouvementInconnu => "camera-mouvement-inconnu", 400;
    CameraNonProposee => "camera-non-proposee", 400;
    CameraVitesseInconnue => "camera-vitesse-inconnue", 400;
    ComposantsDuBrouillonChanges => "composants-du-brouillon-changes", 400;
    ConfirmationExplicite => "confirmation-explicite", 403;
    DistributionAEcrire => "distribution-a-ecrire", 400;
    DistributionInvalide => "distribution-invalide", 400;
    DistributionTropLong => "distribution-trop-long", 400;
    DistributionValeurInvalide => "distribution-valeur-invalide", 400;
    EntreeAttendUnMedia => "entree-attend-un-media", 400;
    EntreeAttendUneVideoOriginale => "entree-attend-une-video-originale", 400;
    EntreeInvalide => "entree-de-carte-invalide", 400;
    EntreeNePeutPasPrendreCeRole => "entree-ne-peut-pas-prendre-ce-role", 400;
    EntreesPasEnsemble => "entrees-pas-ensemble", 400;
    FichierSourceInvalide => "fichier-source-invalide", 400;
    GenerationLocaleDesactivee => "generation-locale-desactivee", 400;
    IcLoraPasUnStyle => "ic-lora-pas-un-style", 409;
    IdentifiantConversationInvalide => "identifiant-conversation-invalide", 400;
    IdentifiantSortieInvalide => "identifiant-sortie-invalide", 400;
    ImageDeVideoIllisible => "image-de-video-illisible", 400;
    ImageDeVideoInvalide => "image-de-video-invalide", 400;
    LimiteGenerations => "limite-generations", 400;
    LimiteGenerationsMessage => "limite-generations-message", 400;
    LoraIntrouvable => "lora-introuvable-dans-loras", 409;
    LoraLayoutIntrouvable => "lora-layout-introuvable", 409;
    MaquetteImageDeDebut => "maquette-image-de-debut", 400;
    MaquetteIndisponible => "maquette-indisponible", 409;
    MaquetteLtxSeulement => "maquette-ltx-seulement", 400;
    MaquetteManque => "maquette-manque", 409;
    MaquetteNeCorrespondPas => "maquette-ne-correspond-pas", 400;
    MaquetteNouvelleVideo => "maquette-nouvelle-video", 400;
    MaquettePasPrete => "maquette-pas-prete", 409;
    MaquetteValeurInvalide => "maquette-valeur-invalide", 400;
    ChoixAvecLeSon => "choix-avec-le-son", 200;
    ChoixFinesse => "choix-finesse", 200;
    ChoixFormatAutre => "choix-format-autre", 200;
    ChoixFormatLibre => "choix-format-libre", 200;
    ChoixSansLeSon => "choix-sans-le-son", 200;
    ModeleAbsentIci => "modele-absent-ici", 409;
    ModeleSansCesEntrees => "modele-sans-ces-entrees", 400;
    NombreInvalide => "nombre-invalide", 400;
    NombrePasIci => "nombre-pas-ici", 400;
    ModeleNeSeChangePasIci => "modele-ne-se-change-pas-ici", 400;
    ModeleNeSeChoisitPas => "modele-ne-se-choisit-pas", 400;
    ModeleSeChangeSeul => "modele-se-change-seul", 400;
    ModificationsInvalides => "modifications-invalides", 400;
    MoteurExecuteDeja => "moteur-execute-deja", 409;
    NePeutPlusEtreRelancee => "ne-peut-plus-etre-relancee", 409;
    NePrendPasDImageIci => "ne-prend-pas-d-image-ici", 400;
    NePrendPasPourLaSuite => "ne-prend-pas-pour-la-suite", 400;
    OperationGpuEnCours => "operation-gpu-en-cours", 409;
    OriginalIndisponible => "original-indisponible", 400;
    ParametresOutilInvalides => "parametres-outil-invalides", 502;
    ParametresOutilModeleInvalides => "parametres-outil-modele-invalides", 502;
    PasDeMaquette => "pas-de-maquette", 400;
    PlusDePlacePour => "plus-de-place-pour", 400;
    PlusLaTacheCourante => "plus-la-tache-courante", 409;
    PriseCloudPasRefaite => "prise-cloud-pas-refaite", 400;
    PriseInvalide => "prise-de-refaire-invalide", 400;
    PromptFixeParLeWorkflow => "prompt-fixe-par-le-workflow", 400;
    PromptTropLongCamera => "prompt-trop-long-camera", 400;
    PromptTropLongDistribution => "prompt-trop-long-distribution", 400;
    PromptVide => "prompt-de-proposition-vide", 400;
    PropositionNonModifiable => "proposition-non-modifiable", 403;
    RaisonDite => "raison-dite", 400;
    ReferenceDuModeleIntrouvable => "reference-du-modele-introuvable", 400;
    ReferencePrepareeInvalide => "reference-preparee-invalide", 400;
    RefilmPasCeModele => "refilm-pas-ce-modele", 400;
    ReglageChangeAttendGenerer => "reglage-change-attend-generer", 409;
    RolesDesEntreesInvalides => "roles-des-entrees-invalides", 400;
    SerieImagesSeulement => "serie-images-seulement", 400;
    SerieListe => "serie-liste", 400;
    SeriePrompt => "serie-prompt", 400;
    SerieTermineeOuExpiree => "serie-terminee-ou-expiree", 409;
    UneGenerationALaFois => "une-generation-a-la-fois", 502;
    VersionFinaleResteFinale => "version-finale-reste-finale", 400;
    VersionIndisponible => "version-indisponible", 400;
    WorkflowChangeDepuis => "workflow-change-depuis", 409;
    ModeleChangeDepuis => "modele-change-depuis", 409;
    WorkflowModifieAutorisation => "workflow-modifie-autorisation", 409;
    WorkflowModifieRelancer => "workflow-modifie-relancer", 409;
    WorkflowNeSeFaitPasSans => "workflow-ne-se-fait-pas-sans", 400;
    WorkflowPasPret => "workflow-pas-pret", 409;
    WorkflowSansProfilFinal => "workflow-sans-profil-final", 400;
    ReponseEnCoursAttendre => "reponse-en-cours-attendre", 409;
    ActionInconnue => "action-inconnue", 400;
    ActionInvalide => "action-invalide", 400;
    IdentifiantGenerationRequis => "identifiant-generation-requis", 400;
    GenerationDejaEnCours => "generation-deja-en-cours", 409;
    AxolitheRepondAttendre => "axolithe-repond-attendre", 409;
    CreationInterrompue => "creation-interrompue", 500;
    AttendreFinGenerationEnCours => "attendre-fin-generation-en-cours", 409;
    // La file des créations et les films (routes/file.rs, routes/film.rs).
    FilePleine => "file-pleine", 409;
    FileIntrouvable => "file-introuvable", 404;
    FileSansCloud => "file-sans-cloud", 409;
    FileInterrompue => "file-interrompue", 500;
    PlanDejaFait => "plan-deja-fait", 409;
    PlanSansTexte => "plan-sans-texte", 400;
    PlanAttendCeluiDAvant => "plan-attend-celui-d-avant", 409;
    PlanSuiteDetachee => "plan-suite-detachee", 409;
    PlanAvantCoupe => "plan-avant-coupe", 409;
    PlanSansSaPrise => "plan-sans-sa-prise", 409;
    PlanModeleIndisponible => "plan-modele-indisponible", 409;
    PlanModeleNeProlongePas => "plan-modele-ne-prolonge-pas", 409;
    PlanTropLong => "plan-trop-long", 409;
    PlanSansImageDeDebut => "plan-sans-image-de-debut", 409;
    PlanBobinePleine => "plan-bobine-pleine", 409;
    FilmRienACreer => "film-rien-a-creer", 409;
    FilmCoupe => "film-coupe", 502;
    FilmRefuse => "film-refuse", 502;
    FilmSansPlan => "film-sans-plan", 502;
    BobineChangeeDepuis => "bobine-changee-depuis", 409;
    FilmTailleTenue => "film-taille-tenue", 409;
    ModelePasCetteTaille => "modele-pas-cette-taille", 409;
    PlanSeCree => "plan-se-cree", 409;
    ReglageInvalide => "reglage-auto-invalide", 400;
    // Les modèles de chat distants (axolithe-distants : lib/remote-models.mjs, lib/chat-model.mjs, lib/chatgpt.mjs,
    // lib/claude.mjs, lib/openrouter.mjs, les routes /api/remote/*). {detail} : « (ce que le service a dit) » ou rien.
    DistantChampInvalide => "distant-champ-invalide", 400;
    DistantAdresseIncomplete => "distant-adresse-incomplete", 400;
    DistantAdresseProtocole => "distant-adresse-protocole", 400;
    DistantCleDansAdresse => "distant-cle-dans-adresse", 400;
    DistantHttpEnClair => "distant-http-en-clair", 400;
    DistantConnexionInvalide => "distant-connexion-invalide", 400;
    DistantNomDuModeleManquant => "distant-nom-du-modele-manquant", 400;
    DistantContexteInvalide => "distant-contexte-invalide", 400;
    DistantIdInvalide => "distant-id-invalide", 400;
    DistantEffortInvalide => "distant-effort-invalide", 400;
    DistantConnexionsIllisibles => "distant-connexions-illisibles", 500;
    DistantConnexionIntrouvable => "distant-connexion-introuvable", 404;
    DistantCentConnexions => "distant-cent-connexions", 400;
    DistantFournisseurInconnu => "distant-fournisseur-inconnu", 400;
    DistantReponseEnCours => "distant-reponse-en-cours", 409;
    DistantAttendreRetirerCompte => "distant-attendre-retirer-compte", 409;
    DistantAttendreRetirerModele => "distant-attendre-retirer-modele", 409;
    DistantModeleLocalParSaReflexion => "distant-modele-local-par-sa-reflexion", 409;
    DistantModelesIllisibles => "distant-modeles-illisibles", 502;
    DistantModelesIllisiblesPourLInstant => "distant-modeles-illisibles-pour-l-instant", 502;
    DistantModeleNonPropose => "distant-modele-non-propose", 400;
    DistantEffortNonPropose => "distant-effort-non-propose", 400;
    DistantAucunModele => "distant-aucun-modele", 409;
    DistantReponseInterrompue => "distant-reponse-interrompue", 409;
    DistantNeRepondPas => "distant-ne-repond-pas", 502;
    DistantIntrouvable => "distant-introuvable", 502;
    DistantLent => "distant-lent", 502;
    DistantSansReponse => "distant-sans-reponse", 502;
    DistantSansOutils => "distant-sans-outils", 502;
    DistantSansImages => "distant-sans-images", 502;
    DistantCertificatRefuse => "distant-certificat-refuse", 502;
    DistantCleRefusee => "distant-cle-refusee", 502;
    DistantCleDuChampRefusee => "distant-cle-du-champ-refusee", 502;
    DistantAccesRefuse => "distant-acces-refuse", 502;
    DistantCreditEpuise => "distant-credit-epuise", 502;
    DistantModeleInconnu => "distant-modele-inconnu", 502;
    DistantAdresseIntrouvable => "distant-adresse-introuvable", 502;
    DistantLimiteAtteinte => "distant-limite-atteinte", 502;
    DistantPanne => "distant-panne", 502;
    DistantRefuse => "distant-refuse", 502;
    DistantInterrompu => "distant-interrompu", 502;
    DistantConnexionCoupee => "distant-connexion-coupee", 502;
    DistantReponseArreteeAvantSaFin => "distant-reponse-arretee-avant-sa-fin", 502;
    DistantPasUnService => "distant-pas-un-service", 502;
    DistantRepondMaisPasUnService => "distant-repond-mais-pas-un-service", 502;
    DistantPasDePortLibre => "distant-pas-de-port-libre", 500;
    ConnexionPagePerimee => "connexion-page-perimee", 400;
    ChatgptNonEligible => "chatgpt-non-eligible", 502;
    ChatgptLimiteAtteinte => "chatgpt-limite-atteinte", 502;
    ChatgptUtilisationIndisponible => "chatgpt-utilisation-indisponible", 502;
    ChatgptConnexionInconnue => "chatgpt-connexion-inconnue", 502;
    ChatgptCompteIndisponible => "chatgpt-compte-indisponible", 502;
    ChatgptRouteRefusee => "chatgpt-route-refusee", 502;
    ChatgptTropDeDemandes => "chatgpt-trop-de-demandes", 502;
    ChatgptForceRefusee => "chatgpt-force-refusee", 502;
    ChatgptConnexionRefusee => "chatgpt-connexion-refusee", 502;
    ChatgptAccesRefuse => "chatgpt-acces-refuse", 502;
    ChatgptModeleIndisponible => "chatgpt-modele-indisponible", 502;
    ChatgptPanne => "chatgpt-panne", 502;
    ChatgptRefuse => "chatgpt-refuse", 502;
    ChatgptRefuseStatut => "chatgpt-refuse-statut", 502;
    ChatgptConnexionExpiree => "chatgpt-connexion-expiree", 409;
    ChatgptConnectezVous => "chatgpt-connectez-vous", 409;
    ChatgptAucunModele => "chatgpt-aucun-modele", 502;
    ChatgptConnexionCoupee => "chatgpt-connexion-coupee", 502;
    ChatgptTrameTropGrande => "chatgpt-trame-trop-grande", 502;
    ChatgptReponseIllisible => "chatgpt-reponse-illisible", 502;
    ChatgptReponseInterrompue => "chatgpt-reponse-interrompue", 502;
    ChatgptConnexionPasTerminee => "chatgpt-connexion-pas-terminee", 400;
    ChatgptConnexionRefuseeDansLaPage => "chatgpt-connexion-refusee-dans-la-page", 400;
    ChatgptConnexionRefuseeAvec => "chatgpt-connexion-refusee-avec", 400;
    ChatgptSansCode => "chatgpt-sans-code", 400;
    ChatgptAutreCompte => "chatgpt-autre-compte", 400;
    ChatgptEnregistrementIncomplet => "chatgpt-enregistrement-incomplet", 400;
    ChatgptForfaitNonAccepte => "chatgpt-forfait-non-accepte", 400;
    ChatgptConnecte => "chatgpt-connecte", 200;
    ChatgptRefuseLaConnexion => "chatgpt-refuse-la-connexion", 502;
    ChatgptSansJetonDAcces => "chatgpt-sans-jeton-d-acces", 502;
    ChatgptConfigurationIllisible => "chatgpt-configuration-illisible", 502;
    ChatgptSansJetonDIdentite => "chatgpt-sans-jeton-d-identite", 502;
    ChatgptJetonDIdentiteIllisible => "chatgpt-jeton-d-identite-illisible", 502;
    ChatgptCleDeSignatureIntrouvable => "chatgpt-cle-de-signature-introuvable", 502;
    ChatgptJetonDIdentiteInvalide => "chatgpt-jeton-d-identite-invalide", 502;
    ClaudeAssociezLaCle => "claude-associez-la-cle", 409;
    ClaudeCollezLaCle => "claude-collez-la-cle", 409;
    ClaudeARefuse => "claude-a-refuse", 502;
    ClaudeReponseInterrompue => "claude-reponse-interrompue", 502;
    ClaudeConnexionCoupee => "claude-connexion-coupee", 502;
    ClaudeCreditEpuise => "claude-credit-epuise", 502;
    ClaudeCleRefusee => "claude-cle-refusee", 502;
    ClaudeAccesRefuse => "claude-acces-refuse", 502;
    ClaudeModeleInconnu => "claude-modele-inconnu", 502;
    ClaudeLimiteAtteinte => "claude-limite-atteinte", 502;
    ClaudeRefuse => "claude-refuse", 502;
    ClaudeSurcharge => "claude-surcharge", 502;
    ClaudeErreur => "claude-erreur", 502;
    OpenrouterCodeExpire => "openrouter-code-expire", 502;
    OpenrouterCodeRefuse => "openrouter-code-refuse", 502;
    OpenrouterPanne => "openrouter-panne", 502;
    OpenrouterRefuse => "openrouter-refuse", 502;
    OpenrouterSansListe => "openrouter-sans-liste", 502;
    OpenrouterPasTerminee => "openrouter-pas-terminee", 400;
    OpenrouterRefuseeDansLaPage => "openrouter-refusee-dans-la-page", 400;
    OpenrouterDejaEnCours => "openrouter-deja-en-cours", 409;
    OpenrouterConnecte => "openrouter-connecte", 200;
    OpenrouterAnnulee => "openrouter-annulee", 400;
    OpenrouterSansCle => "openrouter-sans-cle", 502;
    OpenrouterConnectezVous => "openrouter-connectez-vous", 409;
    // Une clé d'API collée (le coffre : les modèles de chat distants, les créations cloud).
    CleInvalide => "cle-invalide", 400;
    CleAvecEspace => "cle-avec-espace", 400;
    CoffreRefuse => "coffre-refuse", 500;
    // Ce que personne n'a prévu : le détail va dans le journal, jamais à la page.
    // Les passages dédiés du modèle de chat (axolithe-agent::passages) : « Enrichir », la scène, les plans, la bobine.
    ModeleRienEcrit => "modele-rien-ecrit", 502;
    MoteurRefuseRequete => "moteur-refuse-requete", 502;
    EnrichirDelaiLocal => "enrichir-delai-local", 504;
    EnrichirDelaiDistant => "enrichir-delai-distant", 504;
    // « Changer la caméra » d'une vidéo faite (lib/refilm.mjs, public/camera-orbit.mjs).
    RefilmCameraInvalide => "refilm-camera-invalide", 400;
    RefilmPivot => "refilm-pivot", 400;
    RefilmTropPetite => "refilm-trop-petite", 400;
    RefilmTropCourte => "refilm-trop-courte", 400;
    RefilmInconnue => "refilm-inconnue", 400;
    RefilmPrise => "refilm-prise", 400;
    RefilmIntrouvable => "refilm-introuvable", 400;
    RefilmALaMain => "refilm-a-la-main", 400;
    RefilmModifiee => "refilm-modifiee", 400;
    RefilmTaille => "refilm-taille", 400;
    RefilmTailleMax => "refilm-taille-max", 400;
    RefilmForme => "refilm-forme", 400;
    RefilmTropLong => "refilm-trop-long", 400;
    RefilmCadence => "refilm-cadence", 400;
    RefilmCameraManque => "refilm-camera-manque", 400;
    RefilmDistance => "refilm-distance", 400;
    RefilmDistanceIndisponible => "refilm-distance-indisponible", 400;
    OrbiteHors => "orbite-hors", 400;
    OrbitePres => "orbite-pres", 400;
    // « Refaire » une prise (lib/remake.mjs, public/take-remake.mjs) ; une famille inconnue (lib/families.mjs).
    RefaireAncienne => "refaire-ancienne", 400;
    RefaireMaquette => "refaire-maquette", 400;
    RefaireDisparue => "refaire-disparue", 404;
    RefaireALaMain => "refaire-a-la-main", 400;
    RefaireModele => "refaire-modele", 400;
    PipelineNonPrisEnCharge => "pipeline-non-pris-en-charge", 400;
    // La maquette d'une vidéo de LTX 2.5 (lib/maquette.mjs) : {dossier}, où poser le fichier qui manque.
    MaquetteLora => "maquette-lora", 409;
    MaquetteProfondeur => "maquette-profondeur", 400;
    MaquetteMoteur => "maquette-moteur", 503;
    MaquetteSansMoteur => "maquette-sans-moteur", 409;
    MaquetteImages => "maquette-images", 400;
    MaquetteScene => "maquette-scene", 502;
    MaquetteTailleInvalide => "maquette-taille-invalide", 400;
    MaquetteIntrouvable => "maquette-introuvable", 404;
    MaquetteTropLourde => "maquette-trop-lourde", 413;
    MaquettePartImage => "maquette-part-image", 400;
    ImageDebutInvalide => "image-debut-invalide", 400;
    IcloraRetenu => "iclora-retenu", 400;
    // L'arrangeur de la Bobine (lib/arrange.mjs, public/montage-arrange.mjs) et les passages qui demandent au modèle de chat ; {rang} : « 1er », « 2e ».
    ArrangeIllisible => "arrange-illisible", 502;
    ArrangePasDePlan => "arrange-pas-de-plan", 502;
    ArrangeTexteNonBloc => "arrange-texte-non-bloc", 400;
    ArrangeTexteSansBloc => "arrange-texte-sans-bloc", 400;
    ArrangeTexteVide => "arrange-texte-vide", 400;
    ArrangeAjoutInconnu => "arrange-ajout-inconnu", 400;
    ArrangePriseIllisible => "arrange-prise-illisible", 400;
    ArrangeAjoutVide => "arrange-ajout-vide", 400;
    ArrangeImageIllisible => "arrange-image-illisible", 400;
    ArrangeTextesPasListe => "arrange-textes-pas-liste", 400;
    ArrangeAjoutsPasListe => "arrange-ajouts-pas-liste", 400;
    ArrangeDemandeVide => "arrange-demande-vide", 400;
    ModeleChatPasPret => "modele-chat-pas-pret", 502;
    ModeleChatRefuse => "modele-chat-refuse", 502;
    ModeleChatDelai => "modele-chat-delai", 504;
    // Le prompt d'un personnage mis dans une vidéo (lib/scene-prompt.mjs) : pourquoi il n'est pas écrit, dit dans une phrase de qui l'a demandé.
    SceneModelePasPret => "scene-modele-pas-pret", 400;
    SceneSansVision => "scene-sans-vision", 400;
    SceneImagesIntrouvables => "scene-images-introuvables", 400;
    SceneRefusee => "scene-refusee", 400;
    SceneTropCourt => "scene-trop-court", 400;
    SceneSansReponse => "scene-sans-reponse", 400;
    SceneErreur => "scene-erreur", 400;
    EnrichirSansMots => "enrichir-sans-mots", 400;
    EnrichirScenePasEcrit => "enrichir-scene-pas-ecrit", 502;
    EnrichirSceneSansVision => "enrichir-scene-sans-vision", 502;
    // Le texte d'une prise écrit d'après ses images (lib/plan-prompt.mjs), et « Animer » (server.mjs).
    PlanSansVision => "plan-sans-vision", 502;
    PlanImagesIntrouvables => "plan-images-introuvables", 502;
    PlanTropCourt => "plan-trop-court", 502;
    PlanDemandeInvalide => "plan-demande-invalide", 400;
    PlanSansImage => "plan-sans-image", 400;
    AnimerSansModele => "animer-sans-modele", 400;
    AnimerImageSeulement => "animer-image-seulement", 400;
    // L'installeur et les mises à jour (étape 9, axolithe-setup) ; la session gardée pour la page (lib/update-session.mjs).
    PaquetInvalide => "paquet-invalide", 400;
    InstallationArretee => "installation-arretee", 409;
    InstallationDisquePlein => "installation-disque-plein", 507;
    InstallationPlaceManquante => "installation-place-manquante", 507;
    InstallationEcriture => "installation-ecriture", 500;
    InstallationAbsente => "installation-absente", 404;
    InstallationSansPaquet => "installation-sans-paquet", 404;
    InstallationAutreSysteme => "installation-autre-systeme", 400;
    InstallationPlusRecente => "installation-plus-recente", 409;
    InstallationDossierRefuse => "installation-dossier-refuse", 400;
    InstallationCheminTropLong => "installation-chemin-trop-long", 400;
    InstallationAxolitheOuvert => "installation-axolithe-ouvert", 409;
    InstallationOccupee => "installation-occupee", 409;
    InstallationFichierTenu => "installation-fichier-tenu", 500;
    InstallationProgrammeDisparu => "installation-programme-disparu", 404;
    InstallationSansWebview => "installation-sans-webview", 500;
    InstallationElement => "installation-element", 500;
    InstallationCreationMac => "installation-creation-mac", 200;
    InstallationCreationSansNvidia => "installation-creation-sans-nvidia", 200;
    InstallationCreationProcesseur => "installation-creation-processeur", 200;
    InstallationCreationCarteAncienne => "installation-creation-carte-ancienne", 200;
    InstallationCreationPiloteAncien => "installation-creation-pilote-ancien", 200;
    RepriseEchouee => "reprise-echouee", 500;
    ReparationSansPaquet => "reparation-sans-paquet", 404;
    MiseAJourRefusee => "mise-a-jour-refusee", 409;
    MiseAJourAucune => "mise-a-jour-aucune", 409;
    MiseAJourOccupe => "mise-a-jour-occupe", 409;
    MiseAJourNonInstalle => "mise-a-jour-non-installe", 409;
    SessionMajInvalide => "session-maj-invalide", 400;
    SessionMajImage => "session-maj-image", 400;
    SessionMajEtat => "session-maj-etat", 400;
    SessionMajMessage => "session-maj-message", 400;
    SessionMajContenu => "session-maj-contenu", 400;
    SessionMajTropDeMessages => "session-maj-trop-de-messages", 400;
    SessionMajTropLourde => "session-maj-trop-lourde", 413;
    SessionMajCopieInvalide => "session-maj-copie-invalide", 500;
    ErreurInattendue => "erreur-inattendue", 500;
}

/// Ce que la réponse ajoute à la phrase, que la page lit (`busy`, `stale`, `held` dans server.mjs).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Drapeaux {
    /// Occupé : la page redemande d'elle-même (la mise à jour).
    pub occupe: bool,
    /// Écrit ailleurs depuis : la page relit la conversation.
    pub perime: bool,
    /// Une proposition gardée pour « Générer », un réglage changé depuis.
    pub retenue: bool,
}

/// Une erreur à dire : son code, son statut, les valeurs de sa phrase (`{nom}`), et sa cause pour le journal.
#[derive(Debug, Clone)]
pub struct Probleme {
    pub code: Code,
    pub statut: u16,
    pub drapeaux: Drapeaux,
    valeurs: Vec<(&'static str, String)>,
    cause: Option<String>,
}

impl Probleme {
    pub fn new(code: Code) -> Self {
        Probleme {
            code,
            statut: code.statut(),
            drapeaux: Drapeaux::default(),
            valeurs: Vec::new(),
            cause: None,
        }
    }

    /// Une valeur de la phrase : `{nom}` y est remplacé.
    pub fn avec(mut self, nom: &'static str, valeur: impl fmt::Display) -> Self {
        self.valeurs.push((nom, valeur.to_string()));
        self
    }

    /// Un autre statut que celui du code (le même texte sert parfois à deux statuts dans server.mjs).
    pub fn statut(mut self, statut: u16) -> Self {
        self.statut = statut;
        self
    }

    pub fn drapeaux(mut self, drapeaux: Drapeaux) -> Self {
        self.drapeaux = drapeaux;
        self
    }

    /// Ce qui a mal tourné, pour le journal seulement.
    pub fn cause(mut self, cause: impl fmt::Display) -> Self {
        self.cause = Some(cause.to_string());
        self
    }

    /// Une erreur que personne n'a prévue : « Erreur locale inattendue », sa cause gardée pour le journal.
    pub fn interne(cause: impl fmt::Display) -> Self {
        Probleme::new(Code::ErreurInattendue).cause(cause)
    }

    pub fn cause_journal(&self) -> Option<&str> {
        self.cause.as_deref()
    }

    /// La valeur `nom` de sa phrase, si elle a été donnée (le statut HTTP d'un téléchargement refusé).
    pub fn valeur(&self, nom: &str) -> Option<&str> {
        self.valeurs
            .iter()
            .find(|(sien, _)| *sien == nom)
            .map(|(_, valeur)| valeur.as_str())
    }

    /// La phrase dite à l'utilisateur.
    pub fn texte(&self) -> String {
        crate::textes::texte(self.code, &self.valeurs)
    }

    /// Le corps JSON de la réponse : `{"error": phrase, "code": clé}`, et les drapeaux quand ils sont levés.
    pub fn corps(&self) -> Value {
        let mut corps = Map::new();
        corps.insert("error".into(), json!(self.texte()));
        corps.insert("code".into(), json!(self.code.cle()));
        if self.drapeaux.occupe {
            corps.insert("busy".into(), json!(true));
        }
        if self.drapeaux.perime {
            corps.insert("stale".into(), json!(true));
        }
        if self.drapeaux.retenue {
            corps.insert("held".into(), json!(true));
        }
        Value::Object(corps)
    }
}

impl fmt::Display for Probleme {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.texte(), self.code.cle())?;
        if let Some(cause) = &self.cause {
            write!(f, " : {cause}")?;
        }
        Ok(())
    }
}

impl std::error::Error for Probleme {}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_corps_porte_la_phrase_le_code_et_les_drapeaux() {
        let probleme = Probleme::new(Code::RequeteTropLourde)
            .avec("mo", 20)
            .drapeaux(Drapeaux {
                occupe: true,
                ..Drapeaux::default()
            });
        assert_eq!(probleme.statut, 413);
        assert_eq!(
            probleme.corps(),
            json!({ "error": "La requête dépasse 20 Mo.", "code": "requete-trop-lourde", "busy": true })
        );
    }

    #[test]
    fn la_cause_reste_au_journal() {
        let probleme = Probleme::interne("disque plein");
        assert_eq!(probleme.statut, 500);
        assert!(!probleme.corps().to_string().contains("disque"));
        assert_eq!(probleme.cause_journal(), Some("disque plein"));
    }

    #[test]
    fn les_cles_sont_uniques() {
        let mut vues = std::collections::HashSet::new();
        for code in Code::TOUS {
            assert!(vues.insert(code.cle()), "clé en double : {}", code.cle());
        }
    }
}
