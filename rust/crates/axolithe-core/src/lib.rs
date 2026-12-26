//! Axolithe, ce que toutes les parties partagent : les erreurs et leurs phrases, les dossiers, les écritures
//! sûres, le signal d'arrêt, le fil d'événements vers la page et la file de travail unique.
//!
//! Ne dépend d'aucune autre partie d'Axolithe : toutes dépendent d'elle.

pub mod ancien_nom;
pub mod annulation;
pub mod chemins;
pub mod coffre;
pub mod disque;
pub mod erreur;
pub mod evenements;
pub mod fichiers;
pub mod file;
pub mod formats;
pub mod json;
pub mod textes;
pub mod verrous;

pub use annulation::Annulation;
pub use erreur::{Code, Drapeaux, Probleme};

/// La version d'Axolithe, celle du programme : celle du workspace, ou `AXOLITHE_VERSION` donnée à la compilation (la
/// version publiée, fixée par rust/outils/fabriquer.mjs ; une seconde version pour essayer une mise à jour).
pub const VERSION: &str = match option_env!("AXOLITHE_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// Les ports d'Axolithe, toujours dans cet ordre : la page garde son stockage par port, et le retrouve ainsi. Loin les uns
/// des autres (Windows réserve les ports par centaines), hors de ceux que les systèmes donnent d'office (32768 et plus).
pub const PORTS: [u16; 6] = [8787, 11787, 13787, 15787, 17787, 19787];
