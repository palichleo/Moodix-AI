//! Les créations, vues de la boucle : ce que le serveur donne (`moodix-create::Createur` et les créations cloud), pour
//! proposer un appel du modèle, attendre l'accord, lancer, suivre, arrêter, et retrouver une prise par son appel.

use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::film::{AEcrire, Ecrit};
use moodix_core::{Code, Probleme};

/// Ce qu'une demande au créateur sait en plus de son appel (`runtime.request`).
#[derive(Debug, Clone, Default)]
pub struct Contexte {
    pub conversation: String,
    pub tour: String,
    /// Les messages tels que le modèle les a lus.
    pub messages: Vec<Value>,
    /// Les images que l'utilisateur nomme (`citedImages`).
    pub citees: Vec<Value>,
    /// Demandée dans le Chat : avec les LoRA gardés pour son modèle.
    pub gardes: bool,
}

/// Ce que la page ou le tour décide d'une proposition (`/api/tools/execute`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Accord {
    pub proposition: String,
    /// `once`, `always`, `auto`.
    pub permission: Option<String>,
    pub jeton: Option<String>,
    pub studio: bool,
    pub onglet: String,
    pub bobine: Option<Value>,
    /// L'accord d'une création cloud, à ce prix (`cloudAgreement`).
    pub accord_cloud: Option<Value>,
}

/// Les réglages de la génération que la boucle lit.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reglages {
    /// « Tout autoriser » : les créations de cet ordinateur partent sans rien demander.
    pub tout_autoriser: bool,
    /// Les outils permis dans un message (`maxIterations`).
    pub tours_max: i64,
}

/// Une création du Chat acceptée, confiée à la file avec tout ce qu'il faut pour la faire sans son tour.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Confiee {
    pub demande: Value,
    pub accord: Accord,
    /// Demandée dans le Studio, et gardée à son écran : son résultat le dit au modèle.
    pub studio: bool,
    pub gardee: bool,
    /// Les résultats des images déjà faites de sa série.
    #[serde(default)]
    pub contenus: Vec<String>,
    /// Combien de fois elle se fait en tout, celles d'avant une reprise comprises ; 0 : ce que dit sa série.
    #[serde(default)]
    pub total: usize,
}

/// La place d'une création dans la file, rendue quand elle est lâchée.
pub trait PlaceEnFile: Send + Sync {
    /// Rien d'autre ne se crée et rien de demandé avant elle n'attend : elle peut partir.
    fn a_son_tour(&self) -> BoxFuture<'_, bool>;
    /// Les pages relisent la file.
    fn dire(&self) -> BoxFuture<'_, ()>;
    /// La file la fera seule, à cette place, ou la suivra jusqu'à sa fin quand elle est déjà partie (`travail`, le sien) :
    /// son tour finit sans l'attendre. Faux : il la garde.
    fn confier(&self, _confiee: Confiee, _travail: Option<String>) -> BoxFuture<'_, bool> {
        async { false }.boxed()
    }
}

/// Les créations du serveur.
pub trait Creations: Send + Sync {
    /// Une proposition pour cet appel (`runtime.request`) : la vue que la page montre.
    fn proposer(&self, appel: Value, contexte: Contexte) -> BoxFuture<'_, Result<Value, Probleme>>;
    /// Une proposition acceptée : l'état de la création qui part.
    fn accepter(&self, accord: Accord) -> BoxFuture<'_, Result<Value, Probleme>>;
    /// Une proposition refusée (`cancel` par son identifiant) ; déjà acceptée, la création s'arrête.
    fn refuser(&self, proposition: &str);
    /// Une proposition qui attend encore sa décision (locale ou cloud), sans y toucher.
    fn connue(&self, proposition: &str) -> bool;
    /// Une proposition gardée pour « Générer » quoi que disent les réglages (`hold`).
    fn retenir(&self, proposition: &str);
    /// Une proposition acceptée qui attend son tour dans la file : de plus récentes ne l'écartent pas.
    fn garder_pour_la_file(&self, _proposition: &str) {}
    /// La création en cours arrêtée pour de bon.
    fn arreter(&self, travail: &str);
    /// La création en cours ou la dernière, telle que `/api/tools/job` la rend (sa fiche brute).
    fn travail(&self) -> Option<Value>;
    /// Une proposition refaite de son appel reprend ce que l'utilisateur avait changé sur la carte d'`avant` ; faux :
    /// tout n'a pas pu l'être.
    fn reprendre_les_modifs<'a>(&'a self, refaite: Value, _avant: &'a Value) -> BoxFuture<'a, (Value, bool)> {
        async { (refaite, true) }.boxed()
    }
    /// L'image suivante d'une série (`next`).
    fn suivante<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, Result<Value, Probleme>>;
    /// La série s'arrête avant sa dernière image (`endSeries`).
    fn finir_serie<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, ()>;
    /// Les créations acceptées dans ce tour (`turns`).
    fn tours(&self, tour: &str) -> i64;
    fn reglages(&self) -> BoxFuture<'_, Reglages>;
    /// Une consigne pour un modèle qui retouche les images données (`readsInstruction`).
    fn lit_une_consigne<'a>(&'a self, appel: &'a Value, conversation: &'a str) -> BoxFuture<'a, bool>;
    /// Les modèles qui font des vidéos, comme le catalogue les liste (`videoModels`).
    fn modeles_video(&self) -> BoxFuture<'_, Value>;
    /// Les prises rangées pour cet appel dans cette conversation, la plus ancienne d'abord.
    fn prises_de_l_appel<'a>(&'a self, conversation: &'a str, appel: &'a str) -> BoxFuture<'a, Vec<Value>>;
    /// Le prompt d'un personnage mis dans une vidéo, écrit d'après la vidéo et son image (`withScenePrompt`) : les
    /// arguments écrits, ou pourquoi ils restent tels quels. `case` : celle du modèle de chat, que la réponse tient.
    fn ecrire_la_scene(
        &self,
        arguments: Value,
        messages: Vec<Value>,
        conversation: String,
        case: u16,
    ) -> BoxFuture<'_, Result<Value, String>>;
    /// Les résultats de créations de cette conversation arrivés pendant qu'une réponse s'y fait, `(appel, contenu)`, le
    /// plus récent en dernier : écrits à la fin de cette réponse, mais lus par le modèle dès maintenant.
    fn resultats_arrives(&self, _conversation: &str) -> Vec<(String, String)> {
        Vec::new()
    }
    /// Les copies réduites d'une prise d'une session d'avant, refaites d'après ses fichiers (`remakeOutputCopy`).
    fn refaire_les_copies<'a>(&'a self, conversation: &'a str, id: &'a str) -> BoxFuture<'a, ()>;
    /// Les copies réduites d'une prise pour le modèle (faites par la page, sinon ici) : rien quand il n'y en a pas.
    fn copies<'a>(&'a self, conversation: &'a str, fiche: &'a Value) -> BoxFuture<'a, Vec<String>>;
    /// Les copies réduites des images que l'utilisateur a jointes, par nom de fichier, quand aucune page ne les donne : un tour
    /// lancé par le serveur.
    fn copies_jointes<'a>(
        &'a self,
        _conversation: &'a str,
        _messages: &'a [Value],
    ) -> BoxFuture<'a, serde_json::Map<String, Value>> {
        async { serde_json::Map::new() }.boxed()
    }
    /// Plusieurs prises sur une image, chacune sous son numéro (`contactSheet`) : `(« PRISE n », sa copie)`. Rien
    /// quand elle ne se dessine pas.
    fn planche(&self, prises: Vec<(String, String)>) -> BoxFuture<'_, Option<String>>;
    /// Le workflow livré de ce verbe auquel il ne manque qu'un fichier, quand aucun prêt ne le fait (`lackingFile`) :
    /// la carte de son téléchargement, dite avant que rien ne soit fait pour lui.
    fn fichier_manquant<'a>(&'a self, appel: &'a Value) -> BoxFuture<'a, Result<Option<Value>, Probleme>>;
    /// La taille de la vidéo où un personnage est mis (`sourceSize` de server.mjs) : `{width, height}`.
    fn taille_de_la_source<'a>(&'a self, source: &'a Value, conversation: &'a str) -> BoxFuture<'a, Option<Value>>;
    /// La taille de l'image d'un personnage pour une vidéo de cette taille, comme le Studio la choisit (`imageSize`) :
    /// rien quand le workflow d'image fixe la sienne.
    fn taille_de_l_image<'a>(&'a self, video: &'a Value) -> BoxFuture<'a, Option<Value>>;
    /// Une proposition de l'application elle-même, comme le Studio la demande (`/api/tools/action`, `studio`).
    fn proposer_a_la_main<'a>(
        &'a self,
        nom: &'a str,
        arguments: Value,
        conversation: &'a str,
        projet: &'a str,
    ) -> BoxFuture<'a, Result<Value, Probleme>>;
    /// Prend sa place dans la file pour cette proposition ; rien pour une création qui n'y va pas (cloud).
    fn prendre_place<'a>(
        &'a self,
        _demande: &'a Value,
        _conversation: &'a str,
        _projet: &'a str,
    ) -> BoxFuture<'a, Option<Box<dyn PlaceEnFile>>> {
        async { None }.boxed()
    }
    /// Écrit un film dans une bobine neuve, plan par plan.
    fn ecrire_le_film(&self, _film: AEcrire) -> BoxFuture<'_, Result<Ecrit, Probleme>> {
        async { Err(Probleme::new(Code::GenerationLocaleDesactivee)) }.boxed()
    }
}

/// Sans créations (les essais qui n'en font pas) : chaque demande est refusée comme la création désactivée.
pub struct SansCreations;

impl Creations for SansCreations {
    fn proposer(&self, _appel: Value, _contexte: Contexte) -> BoxFuture<'_, Result<Value, Probleme>> {
        async { Err(Probleme::new(Code::GenerationLocaleDesactivee)) }.boxed()
    }

    fn accepter(&self, _accord: Accord) -> BoxFuture<'_, Result<Value, Probleme>> {
        async { Err(Probleme::new(Code::AppelExpire)) }.boxed()
    }

    fn refuser(&self, _proposition: &str) {}

    fn connue(&self, _proposition: &str) -> bool {
        false
    }

    fn retenir(&self, _proposition: &str) {}

    fn arreter(&self, _travail: &str) {}

    fn travail(&self) -> Option<Value> {
        None
    }

    fn suivante<'a>(&'a self, _serie: &'a str) -> BoxFuture<'a, Result<Value, Probleme>> {
        async { Err(Probleme::new(Code::SerieTermineeOuExpiree)) }.boxed()
    }

    fn finir_serie<'a>(&'a self, _serie: &'a str) -> BoxFuture<'a, ()> {
        async {}.boxed()
    }

    fn tours(&self, _tour: &str) -> i64 {
        0
    }

    fn reglages(&self) -> BoxFuture<'_, Reglages> {
        async {
            Reglages {
                tours_max: 10,
                ..Reglages::default()
            }
        }
        .boxed()
    }

    fn lit_une_consigne<'a>(&'a self, _appel: &'a Value, _conversation: &'a str) -> BoxFuture<'a, bool> {
        async { false }.boxed()
    }

    fn modeles_video(&self) -> BoxFuture<'_, Value> {
        async { Value::Array(Vec::new()) }.boxed()
    }

    fn prises_de_l_appel<'a>(&'a self, _conversation: &'a str, _appel: &'a str) -> BoxFuture<'a, Vec<Value>> {
        async { Vec::new() }.boxed()
    }

    fn ecrire_la_scene(
        &self,
        _arguments: Value,
        _messages: Vec<Value>,
        _conversation: String,
        _case: u16,
    ) -> BoxFuture<'_, Result<Value, String>> {
        async { Err("raison inconnue".to_string()) }.boxed()
    }

    fn refaire_les_copies<'a>(&'a self, _conversation: &'a str, _id: &'a str) -> BoxFuture<'a, ()> {
        async {}.boxed()
    }

    fn copies<'a>(&'a self, _conversation: &'a str, _fiche: &'a Value) -> BoxFuture<'a, Vec<String>> {
        async { Vec::new() }.boxed()
    }

    fn planche(&self, _prises: Vec<(String, String)>) -> BoxFuture<'_, Option<String>> {
        async { None }.boxed()
    }

    fn fichier_manquant<'a>(&'a self, _appel: &'a Value) -> BoxFuture<'a, Result<Option<Value>, Probleme>> {
        async { Ok(None) }.boxed()
    }

    fn taille_de_la_source<'a>(&'a self, _source: &'a Value, _conversation: &'a str) -> BoxFuture<'a, Option<Value>> {
        async { None }.boxed()
    }

    fn taille_de_l_image<'a>(&'a self, _video: &'a Value) -> BoxFuture<'a, Option<Value>> {
        async { None }.boxed()
    }

    fn proposer_a_la_main<'a>(
        &'a self,
        _nom: &'a str,
        _arguments: Value,
        _conversation: &'a str,
        _projet: &'a str,
    ) -> BoxFuture<'a, Result<Value, Probleme>> {
        async { Err(Probleme::new(Code::GenerationLocaleDesactivee)) }.boxed()
    }
}
