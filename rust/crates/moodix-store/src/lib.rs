//! Moodix, les fiches : une base SQLite, un seul fichier (`moodix.sqlite` du dossier des données), où une écriture
//! est faite en entier ou pas du tout. Elle remplace la quarantaine de fichiers JSON de l'ancien serveur ; les
//! images, vidéos et sons restent des fichiers.
//!
//! Frontière :
//! - `Base` : ouverte une fois par le serveur, migrée à son ouverture (sauvegardée avant), partagée ;
//!   `Base::avec` fait un travail sur la connexion hors du fil des demandes.
//! - `reglages` : les réglages, un objet JSON par clé.
//! - `reprise` : la reprise de l'ancien dossier (étape 2).
//! - `references` (#ref2 d'un projet), `bobines`, `distribution`, `vignettes` : leurs fiches ; leurs fichiers restent
//!   des fichiers. `instants` et `js` : les dates et les mesures de l'ancien serveur, refaites à l'identique.
//! - À venir (étape 2) : `projets`, `conversations`, `prises`, `corbeille`.
//!
//! Dépend de `moodix-core`.

mod aides;
mod base;
pub mod reglages;
pub mod reprise;

// Les références, les bobines, la Distribution et les vignettes (étape 2, deuxième partie).
pub mod bobines;
pub mod distribution;
pub mod image_taille;
pub mod instants;
pub mod js;
pub mod references;
pub mod vignettes;

pub use base::{Base, MIGRATIONS, Migration};
