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
    // Ce que le nouveau serveur ne sait pas encore faire.
    RouteNonPortee => "route-non-portee", 501;
    // L'application, son arrêt et son instance.
    ApplicationFermeture => "application-fermeture", 409;
    InstanceChangee => "instance-changee", 409;
    OperationEnCoursRelance => "operation-en-cours-relance", 409;
    OperationEnCours => "operation-en-cours", 409;
    InstanceDejaOuverte => "instance-deja-ouverte", 409;
    PortOccupe => "port-occupe", 409;
    DossierPageIntrouvable => "dossier-page-introuvable", 500;
    // La base des fiches.
    BaseIllisible => "base-illisible", 500;
    BaseTropRecente => "base-trop-recente", 500;
    SauvegardeBaseImpossible => "sauvegarde-base-impossible", 500;
    // Les téléchargements (moodix-net) ; les phrases de lib/model-downloads.mjs.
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
    // Le moteur Python des créations (moodix-engines::python) ; les phrases de lib/generation-worker.mjs.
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
    // Une création que la carte n'a pas pu faire, dite dans les mots de l'utilisateur (lib/generation-failure.mjs).
    CarteSansMemoire => "carte-sans-memoire", 503;
    CarteSansMemoireSuite => "carte-sans-memoire-suite", 503;
    // Les références d'un projet (« #ref2 »), leurs fichiers et leurs envois.
    ProjetInvalide => "projet-invalide", 400;
    ProjetIntrouvable => "projet-introuvable", 404;
    ApplicationOccupee => "application-occupee", 409;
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
    ApercuIntrouvable => "apercu-introuvable", 404;
    AttendreModifierRessource => "attendre-modifier-ressource", 409;
    AttendreSupprimerRessource => "attendre-supprimer-ressource", 409;
    // Les bobines d'un projet (lib/montages.mjs) : {etiquette} est « Prise 3 », « Son 2 », « Prise 3, photo »…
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
    DistributionIllisible => "distribution-illisible", 500;
    DistributionMembreParti => "distribution-membre-parti", 404;
    DistributionTropDeMembres => "distribution-trop-de-membres", 400;
    DistributionMotPris => "distribution-mot-pris", 400;
    // Les vignettes des créations, faites par la page (lib/thumbnails.mjs).
    VignetteInvalide => "vignette-invalide", 400;
    VignetteJpeg => "vignette-jpeg", 400;
    VignetteTropLourde => "vignette-trop-lourde", 413;
    VignetteIntrouvable => "vignette-introuvable", 404;
    CouleursVignetteInvalides => "couleurs-vignette-invalides", 400;
    // La bibliothèque des modèles : familles et workflows livrés ({raison} : la phrase d'origine, en anglais).
    FamilleInvalide => "famille-invalide", 500;
    WorkflowInvalide => "workflow-invalide", 400;
    // Ce que personne n'a prévu : le détail va dans le journal, jamais à la page.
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
