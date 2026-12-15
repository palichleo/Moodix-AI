//! Ce que Moodix sait d'un modèle d'un service : ce qu'il prend par verbe, ses durées, ses formats, son prix publié ;
//! et une demande telle qu'elle partirait. Les listes fermées (comptes, genres, verbes, places) sont des types.

use serde_json::{Map, Value, json};

use moodix_core::coffre::NomDeCle;
use moodix_store::js::nombre;

/// Les comptes de création : une liste fermée, OpenRouter d'abord (celui que Moodix connaît déjà par le chat).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Compte {
    OpenRouter,
    Runware,
}

/// Où est la clé d'un compte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceDeCle {
    /// Celle de sa connexion de chat (OpenRouter).
    Connexion,
    /// Une clé collée pour créer seulement (Runware).
    Propre,
}

impl Compte {
    pub const TOUS: [Compte; 2] = [Compte::OpenRouter, Compte::Runware];

    pub fn id(self) -> &'static str {
        match self {
            Compte::OpenRouter => "openrouter",
            Compte::Runware => "runware",
        }
    }

    pub fn depuis(id: &str) -> Option<Compte> {
        Compte::TOUS.into_iter().find(|compte| compte.id() == id)
    }

    pub fn nom(self) -> &'static str {
        match self {
            Compte::OpenRouter => "OpenRouter",
            Compte::Runware => "Runware",
        }
    }

    pub fn source_de_cle(self) -> SourceDeCle {
        match self {
            Compte::OpenRouter => SourceDeCle::Connexion,
            Compte::Runware => SourceDeCle::Propre,
        }
    }

    /// Sa clé dans le coffre : pour OpenRouter, celle de la connexion de chat.
    pub fn cle(self) -> NomDeCle {
        match self {
            Compte::OpenRouter => NomDeCle::OpenRouter,
            Compte::Runware => NomDeCle::Runware,
        }
    }
}

impl SourceDeCle {
    pub fn nom(self) -> &'static str {
        match self {
            SourceDeCle::Connexion => "remote",
            SourceDeCle::Propre => "own",
        }
    }
}

/// Ce qu'une création fait.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Media {
    Image,
    Video,
    Audio,
}

impl Media {
    pub fn nom(self) -> &'static str {
        match self {
            Media::Image => "image",
            Media::Video => "video",
            Media::Audio => "audio",
        }
    }

    pub fn depuis(nom: &str) -> Option<Media> {
        [Media::Image, Media::Video, Media::Audio]
            .into_iter()
            .find(|media| media.nom() == nom)
    }

    /// Le dossier des sorties de ce genre (`OUTPUT_FOLDERS`).
    pub fn dossier(self) -> &'static str {
        match self {
            Media::Image => "image",
            Media::Video => "video",
            Media::Audio => "son",
        }
    }
}

/// Les verbes de Moodix qu'un service peut faire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Verbe {
    CreerImage,
    CreerVideo,
    CreerSon,
}

impl Verbe {
    pub const TOUS: [Verbe; 3] = [Verbe::CreerImage, Verbe::CreerVideo, Verbe::CreerSon];

    pub fn nom(self) -> &'static str {
        match self {
            Verbe::CreerImage => "create_image",
            Verbe::CreerVideo => "create_video",
            Verbe::CreerSon => "create_audio",
        }
    }

    pub fn depuis(nom: &str) -> Option<Verbe> {
        Verbe::TOUS.into_iter().find(|verbe| verbe.nom() == nom)
    }

    /// Les places de ce verbe (lib/tasks.json), dans leur ordre.
    pub fn roles(self) -> &'static [Role] {
        match self {
            Verbe::CreerImage => &[Role::Source, Role::Reference],
            Verbe::CreerVideo => &[Role::StartImage, Role::EndImage, Role::Reference, Role::Dialogue],
            Verbe::CreerSon => &[],
        }
    }
}

/// Les places d'une demande.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    Source,
    StartImage,
    EndImage,
    Reference,
    /// Une réplique, en son : donnée dans le Studio seulement (`hand`).
    Dialogue,
}

impl Role {
    pub fn nom(self) -> &'static str {
        match self {
            Role::Source => "source",
            Role::StartImage => "start_image",
            Role::EndImage => "end_image",
            Role::Reference => "reference",
            Role::Dialogue => "dialogue",
        }
    }

    pub fn depuis(nom: &str) -> Option<Role> {
        [
            Role::Source,
            Role::StartImage,
            Role::EndImage,
            Role::Reference,
            Role::Dialogue,
        ]
        .into_iter()
        .find(|role| role.nom() == nom)
    }

    /// Son nom en français, pour les phrases dites à l'utilisateur (`ROLE_WORDS`) ; une réplique n'en a pas.
    pub fn mots(self) -> &'static str {
        match self {
            Role::Source => "une image ou une vidéo à reprendre",
            Role::StartImage => "une image de début",
            Role::EndImage => "une image de fin",
            Role::Reference => "des sujets",
            Role::Dialogue => "dialogue",
        }
    }

    /// La place prend des images (toutes sauf la réplique, un son).
    pub fn images(self) -> bool {
        match self {
            Role::Source | Role::StartImage | Role::EndImage | Role::Reference => true,
            Role::Dialogue => false,
        }
    }

    /// Plusieurs entrées à cette place.
    pub fn plusieurs(self) -> bool {
        match self {
            Role::Reference => true,
            Role::Source | Role::StartImage | Role::EndImage | Role::Dialogue => false,
        }
    }

    /// Donnée de la main de l'utilisateur seulement.
    pub fn a_la_main(self) -> bool {
        match self {
            Role::Dialogue => true,
            Role::Source | Role::StartImage | Role::EndImage | Role::Reference => false,
        }
    }
}

/// Les durées d'un modèle, en secondes.
#[derive(Debug, Clone, PartialEq)]
pub struct Durees {
    pub min: f64,
    pub max: f64,
    pub liste: Option<Vec<f64>>,
}

impl Durees {
    pub fn json(&self) -> Value {
        let mut durees = Map::new();
        durees.insert("min".into(), nombre(self.min));
        durees.insert("max".into(), nombre(self.max));
        if let Some(liste) = &self.liste {
            durees.insert(
                "list".into(),
                Value::Array(liste.iter().map(|duree| nombre(*duree)).collect()),
            );
        }
        Value::Object(durees)
    }
}

/// Les résolutions qu'un modèle dit : la clé absente, `null`, ou une liste.
#[derive(Debug, Clone, PartialEq)]
pub enum Resolutions {
    Absentes,
    Aucune,
    Liste(Vec<String>),
}

impl Resolutions {
    pub fn liste(&self) -> &[String] {
        match self {
            Resolutions::Liste(liste) => liste,
            Resolutions::Absentes | Resolutions::Aucune => &[],
        }
    }
}

/// Ce que chaque place prend (« image »).
pub type Medias = Vec<(Role, Vec<String>)>;

/// Ce qu'un modèle prend pour un verbe.
#[derive(Debug, Clone, PartialEq)]
pub struct Usage {
    /// Les places, et combien d'entrées chacune prend.
    pub roles: Vec<(Role, u32)>,
    /// Ce que chaque place prend (« image »).
    pub medias: Medias,
    /// Ce qui ne va pas ensemble.
    pub apart: Vec<Vec<Role>>,
    /// Ce qu'il exige.
    pub besoins: Vec<Role>,
    /// Une vidéo, un son de cet ordinateur : jamais pour un service.
    pub video_de_l_ordinateur: bool,
    pub son_de_l_ordinateur: bool,
    pub durees: Option<Durees>,
    pub formats: Option<Vec<String>>,
    pub resolutions: Resolutions,
}

impl Usage {
    /// Combien d'entrées `role` prend (0 : aucune).
    pub fn prend(&self, role: Role) -> u32 {
        self.roles
            .iter()
            .find(|(sien, _)| *sien == role)
            .map_or(0, |(_, nombre)| *nombre)
    }

    pub fn medias_de(&self, role: Role) -> Option<&[String]> {
        self.medias
            .iter()
            .find(|(sien, _)| *sien == role)
            .map(|(_, medias)| medias.as_slice())
    }

    /// Une place par rôle, chacune prenant des images.
    pub fn images(roles: Vec<(Role, u32)>) -> (Vec<(Role, u32)>, Medias) {
        let medias = roles.iter().map(|(role, _)| (*role, vec!["image".into()])).collect();
        (roles, medias)
    }

    pub fn json(&self) -> Value {
        let mut usage = Map::new();
        usage.insert(
            "roles".into(),
            Value::Object(
                self.roles
                    .iter()
                    .map(|(role, nombre)| (role.nom().to_owned(), json!(nombre)))
                    .collect(),
            ),
        );
        usage.insert(
            "media".into(),
            Value::Object(
                self.medias
                    .iter()
                    .map(|(role, medias)| (role.nom().to_owned(), json!(medias)))
                    .collect(),
            ),
        );
        usage.insert(
            "apart".into(),
            Value::Array(
                self.apart
                    .iter()
                    .map(|groupe| Value::Array(groupe.iter().map(|role| json!(role.nom())).collect()))
                    .collect(),
            ),
        );
        usage.insert(
            "needs".into(),
            Value::Array(self.besoins.iter().map(|role| json!(role.nom())).collect()),
        );
        usage.insert(
            "fromComputer".into(),
            json!({ "video": self.video_de_l_ordinateur, "audio": self.son_de_l_ordinateur }),
        );
        usage.insert(
            "durations".into(),
            self.durees.as_ref().map_or(Value::Null, Durees::json),
        );
        usage.insert(
            "formats".into(),
            self.formats.as_ref().map_or(Value::Null, |formats| json!(formats)),
        );
        match &self.resolutions {
            Resolutions::Absentes => {}
            Resolutions::Aucune => {
                usage.insert("resolutions".into(), Value::Null);
            }
            Resolutions::Liste(liste) => {
                usage.insert("resolutions".into(), json!(liste));
            }
        }
        Value::Object(usage)
    }
}

/// Le prix publié d'un modèle, tel que son catalogue le donne (les lignes du service gardées telles quelles).
#[derive(Debug, Clone, PartialEq)]
pub enum Prix {
    /// OpenRouter, une vidéo : ses tarifs par clé (`pricing_skus`), ses tailles, ses résolutions.
    Video {
        skus: Map<String, Value>,
        tailles: Vec<Value>,
        resolutions: Vec<Value>,
    },
    /// OpenRouter, une image : les lignes de prix de chacun de ses fournisseurs, une fois lues.
    Image { tarifs: Option<Vec<Vec<Value>>> },
    /// OpenRouter, un son facturé à la seconde produite.
    Seconde { usd: f64, max_secondes: f64 },
    /// Runware : les tarifs de son schéma (`x-pricing.rates`).
    Tarifs { lignes: Vec<Value> },
}

impl Prix {
    pub fn json(&self) -> Value {
        match self {
            Prix::Video {
                skus,
                tailles,
                resolutions,
            } => json!({ "kind": "video", "skus": skus, "sizes": tailles, "resolutions": resolutions }),
            Prix::Image { tarifs } => json!({ "kind": "image", "pricings": tarifs }),
            Prix::Seconde { usd, max_secondes } => {
                json!({ "kind": "second", "usd": nombre(*usd), "maxSeconds": nombre(*max_secondes) })
            }
            Prix::Tarifs { lignes } => json!({ "kind": "rates", "rates": lignes }),
        }
    }
}

/// Ce que Runware demande pour une tâche, lu dans son schéma.
#[derive(Debug, Clone, PartialEq)]
pub struct FormeRunware {
    pub tache: String,
    /// Les paires largeur × hauteur que le schéma autorise.
    pub paires: Vec<(i64, i64)>,
    pub resolutions: Vec<String>,
    /// Le schéma a un réglage du son (`settings.audio`).
    pub reglage_son: bool,
}

/// Un modèle d'un catalogue.
#[derive(Debug, Clone, PartialEq)]
pub struct ModeleDistant {
    pub compte: Compte,
    /// Son identifiant chez le service.
    pub modele: String,
    /// Runware : le nom de sa page de documentation (son schéma).
    pub doc: Option<String>,
    pub nom: String,
    pub fabricant: String,
    pub media: Media,
    pub description: String,
    pub son: Option<bool>,
    /// `false` : il refuse les images de vraies personnes.
    pub vraies_personnes: Option<bool>,
    pub limites: Vec<String>,
    pub usages: Vec<(Verbe, Usage)>,
    pub prix: Option<Prix>,
    pub forme: Option<FormeRunware>,
    /// Son prix n'est lu qu'une fois le modèle ajouté (Runware, avant son schéma).
    pub non_lu: bool,
}

impl ModeleDistant {
    pub fn usage(&self, verbe: Verbe) -> Option<&Usage> {
        self.usages
            .iter()
            .find(|(sien, _)| *sien == verbe)
            .map(|(_, usage)| usage)
    }

    pub fn usages_json(&self) -> Value {
        usages_json(&self.usages)
    }
}

pub fn usages_json(usages: &[(Verbe, Usage)]) -> Value {
    Value::Object(
        usages
            .iter()
            .map(|(verbe, usage)| (verbe.nom().to_owned(), usage.json()))
            .collect(),
    )
}

/// Ce que coûtera une création, d'après le catalogue ; `max` : `usd` est un plafond.
#[derive(Debug, Clone, PartialEq)]
pub struct Estimation {
    pub usd: f64,
    pub max: bool,
    pub detail: String,
    /// OpenRouter, une vidéo : la résolution comptée.
    pub resolution: Option<String>,
}

impl Estimation {
    pub fn json(&self) -> Value {
        let mut estimation = Map::new();
        estimation.insert("usd".into(), nombre(self.usd));
        estimation.insert("max".into(), json!(self.max));
        estimation.insert("detail".into(), json!(self.detail));
        if let Some(resolution) = &self.resolution {
            estimation.insert("resolution".into(), json!(resolution));
        }
        Value::Object(estimation)
    }
}

/// Un prix qui borne une dépense : un nombre plus grand que zéro (`realPrice`). Zéro ou moins (« -1 » dit un prix
/// variable dans les catalogues d'OpenRouter) n'en est pas un : jamais proposé, et jamais une ligne du registre qui
/// ferait baisser la dépense du mois.
pub fn prix_reel(estimation: Option<Estimation>) -> Option<Estimation> {
    estimation.filter(|estimation| estimation.usd.is_finite() && estimation.usd > 0.0)
}

/// Une demande telle qu'elle part (sans ses fichiers).
#[derive(Debug, Clone, PartialEq)]
pub struct Demande {
    pub verbe: Verbe,
    pub prompt: String,
    pub secondes: Option<f64>,
    pub resolution: Option<String>,
    pub format: Option<String>,
    pub graine: Option<i64>,
    /// Avec le son (toujours, aujourd'hui).
    pub son: bool,
    /// Combien d'entrées à chaque place.
    pub entrees: Vec<(Role, usize)>,
}

impl Demande {
    pub fn compte(&self, role: Role) -> usize {
        self.entrees
            .iter()
            .find(|(sien, _)| *sien == role)
            .map_or(0, |(_, nombre)| *nombre)
    }

    /// Ce que la proposition garde de la demande (`request`).
    pub fn json(&self) -> Value {
        let mut demande = Map::new();
        demande.insert("verb".into(), json!(self.verbe.nom()));
        demande.insert("prompt".into(), json!(self.prompt));
        demande.insert("seconds".into(), self.secondes.map_or(Value::Null, nombre));
        if let Some(resolution) = &self.resolution {
            demande.insert("resolution".into(), json!(resolution));
        }
        if let Some(format) = &self.format {
            demande.insert("format".into(), json!(format));
        }
        if let Some(graine) = self.graine {
            demande.insert("seed".into(), json!(graine));
        }
        demande.insert("audio".into(), json!(self.son));
        demande.insert(
            "inputs".into(),
            Value::Object(
                self.entrees
                    .iter()
                    .map(|(role, nombre)| (role.nom().to_owned(), json!(nombre)))
                    .collect(),
            ),
        );
        Value::Object(demande)
    }
}

/// Un fichier donné à un service : ses octets et son type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fichier {
    pub octets: Vec<u8>,
    pub mime: String,
}

/// Les fichiers d'une demande, place par place.
pub type Fichiers = Vec<(Role, Vec<Fichier>)>;

pub fn fichiers_de(fichiers: &Fichiers, role: Role) -> &[Fichier] {
    fichiers
        .iter()
        .find(|(sien, _)| *sien == role)
        .map_or(&[], |(_, liste)| liste.as_slice())
}
