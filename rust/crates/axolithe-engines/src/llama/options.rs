//! Ce qu'un lancement reçoit (les réglages du modèle), et ce que le moteur demande au monde : les cartes, la mémoire,
//! les builds. Les essais remplacent ce monde.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_core::Probleme;
use axolithe_core::disque::{self, Place};
use axolithe_machine::affectation::Peripheriques;
use axolithe_machine::processus;
use axolithe_models::reglages as reglages_llm;
use axolithe_models::visual_cpp::VisualCpp;
use futures_util::future::BoxFuture;

use super::carte::{self, LireCarte, LireMemoire};
use super::choix;
use super::constats::Constats;
use super::{occupee, part};

/// Ce qu'un lancement reçoit : les réglages du modèle, et ce que la dictée ajoute.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lancement {
    pub moteur: String,
    pub modele: String,
    pub projecteur: String,
    pub contexte: u32,
    pub couches_gpu: i64,
    pub threads: Option<u32>,
    pub threads_batch: Option<u32>,
    /// Faux : llama.cpp ne garde pas en mémoire les prompts déjà lus (la dictée : chaque son est neuf).
    pub cache_des_prompts: bool,
    /// Le modèle de chat : trop gros pour la carte, il s'ouvre avec une partie sur le processeur. La dictée et la
    /// voix, elles, comptent sur le refus de la carte pour passer au processeur.
    pub chat: bool,
    /// Son contexte en 16 bits : ce qu'il donne en 8 n'a pas été mesuré (la voix).
    pub seize: bool,
    /// Ce que l'utilisateur a réglé pour ce modèle : les mots devinés.
    pub options: reglages_llm::Options,
}

impl Lancement {
    pub fn depuis(config: &crate::reglages::ConfigLlm) -> Self {
        Lancement {
            moteur: config.engine_path.clone(),
            modele: config.model_path.clone(),
            projecteur: config.projector_path.clone(),
            contexte: config.context_size,
            couches_gpu: i64::from(config.gpu_layers),
            threads: None,
            threads_batch: None,
            cache_des_prompts: true,
            chat: true,
            seize: false,
            options: config.options.du_lancement(),
        }
    }
}

/// Complète un build d'Axolithe à qui manquent ses bibliothèques de carte (`Builds::completer`).
/// Reçoit le build à compléter et le moteur réglé (qui reste celui du chat).
pub type Completer = Arc<dyn Fn(PathBuf, String) -> BoxFuture<'static, Result<(), Probleme>> + Send + Sync>;

/// Les cartes que ce llama-server reçoit, demandées à chaque démarrage (rien : lancé comme avant).
pub type Cartes = Arc<dyn Fn() -> BoxFuture<'static, Option<Peripheriques>> + Send + Sync>;

/// La place du disque qui tient ce dossier.
pub type LireDisque = Arc<dyn Fn(&Path) -> std::io::Result<Place> + Send + Sync>;

/// La mémoire vive que prend un programme (son numéro donné), en octets.
pub type LirePrise = Arc<dyn Fn(u32) -> Option<u64> + Send + Sync>;

/// Ce que le moteur demande au monde : remplacé dans les essais.
#[derive(Clone)]
pub struct Options {
    pub cartes: Option<Cartes>,
    pub lire_carte: LireCarte,
    pub lire_memoire: LireMemoire,
    pub lire_disque: LireDisque,
    /// Ce qu'un programme a lu depuis son départ (son numéro donné), en octets.
    pub lire_lus: Arc<dyn Fn(u32) -> Option<u64> + Send + Sync>,
    pub lire_prise: LirePrise,
    /// Dit à qui écoute que l'état a changé (le fil d'événements).
    pub avertir: Option<Arc<dyn Fn() + Send + Sync>>,
    /// Ce qu'Axolithe tient lui-même sur une carte, et son nom ; rien : un autre programme qui l'occupe n'est jamais dit.
    pub lire_tenue: Option<occupee::LireTenue>,
    /// Où Axolithe installe les builds de llama.cpp du chat : le moteur est choisi parmi eux avant chaque lancement
    /// (choix.rs). Rien pour la dictée et la voix, lancées avec le leur.
    pub builds: Option<PathBuf>,
    /// Ce que les moteurs disent d'eux-mêmes (remplacé dans les essais).
    pub sondes: Arc<dyn choix::Sondes>,
    /// Complète un build incomplet ; rien : un build incomplet est refusé, avec sa raison.
    pub completer: Option<Completer>,
    /// Ce que les lancements d'avant ont montré.
    pub constats: Arc<Constats>,
    /// Une carte seule ou plusieurs : ce que cet ordinateur a mesuré.
    pub parts: Arc<part::Parts>,
    /// Une création est-elle en cours ? Rien : jamais.
    pub creation: Option<Arc<dyn Fn() -> bool + Send + Sync>>,
    /// Le dossier de son journal sur le disque ; rien : la page seule le montre.
    pub journaux: Option<PathBuf>,
    /// Le dossier où la conversation attend que le modèle revienne d'une création (reprise.rs), et où le début commun à toutes
    /// est gardé (debut.rs) ; rien : tout est relu.
    pub reprise: Option<PathBuf>,
    /// Dit, juste avant qu'il réponde, que toutes ses places sont vides, sauf celle où cette conversation l'attend.
    pub places_vides: Option<Arc<dyn Fn(Option<u16>) + Send + Sync>>,
    /// « Deviner les mots suivants : Automatique » essaie-t-il la tête MTP (devine.rs) ? Pas aujourd'hui : avec elle,
    /// llama.cpp peut s'arrêter au message qui suit une réponse vide (ggml-org/llama.cpp n° 35474, sans correction au
    /// 22/12/2026). À remettre avec une version corrigée. « Toujours » reste au choix de l'utilisateur. Un fichier DFLASH,
    /// lui, est essayé.
    pub mtp_essaye: bool,
    /// Ce que llama.cpp demande à Windows, posé s'il manque avant de lancer un modèle.
    pub visual_cpp: VisualCpp,
}

impl Options {
    pub fn systeme() -> Self {
        Options {
            cartes: None,
            lire_carte: carte::carte_systeme(),
            lire_memoire: carte::memoire_systeme(),
            lire_disque: Arc::new(disque::place),
            lire_lus: Arc::new(processus::lus),
            lire_prise: Arc::new(processus::memoire),
            avertir: None,
            lire_tenue: None,
            builds: None,
            sondes: Arc::new(choix::Systeme),
            completer: None,
            constats: Arc::new(Constats::new(None)),
            parts: Arc::new(part::Parts::new(None)),
            creation: None,
            journaux: None,
            reprise: None,
            places_vides: None,
            mtp_essaye: false,
            visual_cpp: VisualCpp::du_systeme(),
        }
    }
}
