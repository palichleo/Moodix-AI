//! Moodix, les fiches : une base SQLite, un seul fichier (`moodix.sqlite` du dossier des données), où une écriture
//! est faite en entier ou pas du tout. Elle remplace la quarantaine de fichiers JSON de l'ancien serveur ; les
//! images, vidéos et sons restent des fichiers.
//!
//! Frontière :
//! - `Base` : ouverte une fois par le serveur, migrée à son ouverture (sauvegardée avant), partagée ;
//!   `Base::avec` fait un travail sur la connexion hors du fil des demandes.
//! - `reglages` : les réglages, un objet JSON par clé.
//! - `reprise` : la reprise de l'ancien dossier (étape 2).
//! - À venir (étape 2) : `projets`, `conversations`, `prises`, `references`, `bobines`, `corbeille`.
//!
//! Dépend de `moodix-core`.

mod base;
pub mod reglages;
pub mod reprise;

pub use base::{Base, MIGRATIONS, Migration};
