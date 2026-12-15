//! Moodix, ce que toutes les parties partagent : les erreurs et leurs phrases, les dossiers, les écritures
//! sûres, le signal d'arrêt, le fil d'événements vers la page et la file de travail unique.
//!
//! Ne dépend d'aucune autre partie de Moodix : toutes dépendent d'elle.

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

pub use annulation::Annulation;
pub use erreur::{Code, Drapeaux, Probleme};

/// La version de Moodix, celle du programme.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
