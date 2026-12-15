//! Moodix, les fiches : une base SQLite, un seul fichier (`moodix.sqlite` du dossier des données), où une écriture
//! est faite en entier ou pas du tout. Elle remplace la quarantaine de fichiers JSON de l'ancien serveur ; les
//! images, vidéos et sons restent des fichiers.
//!
//! Frontière :
//! - `Base` : ouverte une fois par le serveur, migrée à son ouverture (sauvegardée avant), partagée ;
//!   `Base::avec` et `Base::faire` font un travail sur la connexion hors du fil des demandes.
//! - `reglages`, `preferences` : les réglages, un objet JSON par clé ; les préférences de la page.
//! - `conversations`, `messages`, `journal`, `projets` : l'historique.
//! - `prises`, `medias`, `vignettes`, `effacement`, `corbeille` : les prises, leurs fichiers, leurs corbeilles.
//! - `reprise` : la reprise de l'ancien dossier.
//! - À venir (étape 2, autre partie) : `references`, `bobines`, `distribution`.
//!
//! Dépend de `moodix-core`.

mod base;
pub mod conversations;
pub mod corbeille;
pub mod couverture;
pub mod effacement;
pub mod journal;
pub mod medias;
pub mod messages;
pub mod preferences;
pub mod prises;
pub mod projets;
pub mod reglages;
pub mod reprise;
pub mod texte;
pub mod vignettes;

pub use base::{Base, MIGRATIONS, Migration, Sql};
