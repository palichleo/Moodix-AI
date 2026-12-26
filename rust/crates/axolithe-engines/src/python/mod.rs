//! Le moteur Python des créations (runner/), piloté d'ici, et son environnement privé.
//!
//! - `moteur` : le processus et son protocole (lib/generation-worker.mjs), `protocole` : les lignes échangées.
//! - `environnement` : uv, son Python, les bibliothèques (lib/python-environment.mjs).
//! - `service` : ce que le reste d'Axolithe en voit (`MoteurPython` : préparer, créer, annuler, libérer, état).
//! - `materiel` : ce qui rend la création locale possible ici ou non ; `progression`, `echec` : la barre et les
//!   échecs dits à l'utilisateur. Les versions pour les Paramètres : `axolithe_machine::composants`.

pub mod echec;
pub mod environnement;
pub mod etat;
mod eveil;
pub mod materiel;
pub mod moteur;
pub mod progression;
pub mod protocole;
pub mod service;

pub use service::{MoteurPython, OptionsMoteurPython, ReglagesMoteur};
