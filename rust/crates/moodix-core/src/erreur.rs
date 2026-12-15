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
    RouteGenerationIntrouvable => "route-generation-introuvable", 404;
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
#[derive(Debug)]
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
