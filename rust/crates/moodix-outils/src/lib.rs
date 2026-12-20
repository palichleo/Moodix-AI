//! Moodix, les outils d'agent : ce que le modèle du chat fait sur les fichiers de l'ordinateur et par des
//! commandes. Repris d'Agentix (`crates/agent/src/tools`), dont les descriptions et les schémas ont été mesurés sur
//! deux modèles locaux : ils sont gardés mot pour mot. Rien n'est encore branché sur le chat : la boucle les
//! donnera au modèle.
//!
//! - `workspace` : le dossier où l'agent travaille, et où tombe un chemin (dedans, dehors, sans Workspace).
//! - `accord` : la pièce, donnée de l'extérieur, à qui un outil demande un accord ; il ne montre rien lui-même.
//! - `taille` : la taille d'un résultat, réglée sur la fenêtre du modèle ; ce qui dépasse est gardé sur le disque.
//! - `arguments` : les arguments d'un appel lus et réparés d'après le schéma de l'outil.
//! - `outil` : ce qu'un outil dit au modèle (`Spec`) et ce qu'il rend (`Rendu`, `Echec`).
//! - `appel` : un appel du modèle conduit jusqu'à son résultat, ou jusqu'à l'erreur exacte.
//!
//! Ne dépend que de `moodix-core`.

pub mod accord;
pub mod appel;
pub mod arguments;
pub mod outil;
pub mod taille;
pub mod workspace;

pub use accord::{Accord, Contexte, Demande, Genre, Refus};
pub use appel::{Boite, Sortie};
pub use outil::{Echec, Outil, Rendu, Spec};
pub use taille::Limites;
pub use workspace::{Chemin, Lieu, Workspace};
