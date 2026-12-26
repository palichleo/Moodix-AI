//! Axolithe, les fiches : une base SQLite, un seul fichier (`axolithe.sqlite` du dossier des données), où une écriture
//! est faite en entier ou pas du tout. Elle remplace la quarantaine de fichiers JSON de l'ancien serveur ; les
//! images, vidéos et sons restent des fichiers.
//!
//! Frontière :
//! - `Base` : ouverte une fois par le serveur, migrée à son ouverture (sauvegardée avant), partagée ;
//!   `Base::avec` et `Base::faire` font un travail sur la connexion hors du fil des demandes.
//! - `reglages`, `preferences` : les réglages, un objet JSON par clé ; les préférences de la page.
//! - `conversations`, `messages`, `journal`, `projets` : l'historique.
//! - `prises`, `medias`, `effacement`, `corbeille`, `couverture` : les prises, leurs fichiers, leurs corbeilles.
//! - `references` (#ref2 d'un projet), `bobines`, `distribution`, `vignettes` : leurs fiches ; leurs fichiers restent
//!   des fichiers. `instants` et `js` : les dates et les mesures de l'ancien serveur, refaites à l'identique.
//! - `passage` : les données d'avant le changement de nom prennent celui d'aujourd'hui, et toutes les copies de la base.
//! - `reprise` : la reprise de l'ancien dossier.
//! - `tours` : les tours de l'agent conduits par le serveur (leur ligne ; leur sens est dans `axolithe-boucle`).
//! - `etapes` : ce qu'Axolithe a fait pendant un tour (il pense, lit, génère, attend), gardé avec son message.
//! - `bilan` : ce qu'un tour a pris de temps, gardé avec son dernier message.
//! - `apercus` : les versions des maquettes montrées dans une conversation, dans son dossier.
//! - `changements` : ce que l'agent a changé sur le disque dans une conversation, gardé à côté d'elles pour le défaire.
//! - `programmes` : les programmes que l'agent laisse tourner, leur sortie dans le dossier de leur conversation.
//! - `lectures` : la même question posée à chaque fichier, une réponse par fichier, et le tableau qu'elles font.
//! - `recherche` : retrouver une ancienne conversation par ses mots, et celles qu'un message semble reprendre.
//! - `souvenirs` : ce qu'Axolithe retient de ce que l'utilisateur dit, et ce qu'il en a rappelé au modèle dans chaque conversation.
//! - `taches` : le plan de travail du modèle pendant un tour, gardé avec son dernier message.
//!
//! Dépend d'`axolithe-core`.

pub mod a_reprendre;
pub mod accords;
mod aides;
pub mod allege;
pub mod apercus;
pub mod arrivees;
mod base;
pub mod bilan;
pub mod changements;
pub mod colle;
pub mod compact;
pub mod conversations;
pub mod corbeille;
pub mod couverture;
pub mod effacement;
pub mod en_cours;
pub mod etapes;
pub mod file_creations;
pub mod journal;
pub mod lectures;
pub mod medias;
pub mod messages;
pub mod passage;
pub mod preferences;
pub mod prises;
pub mod programmes;
pub mod projets;
pub mod recherche;
pub mod refaire;
pub mod reglages;
pub mod reprise;
pub mod session_maj;
pub mod sous_agents;
pub mod souvenirs;
pub mod suite;
pub mod taches;
pub mod texte;
pub mod tours;
pub mod traces;
pub mod vignettes;
pub mod web;

// Les références, les bobines, la Distribution et les vignettes (étape 2, deuxième partie).
pub mod bobines;
pub mod distribution;
pub mod image_taille;
pub mod instants;
pub mod js;
pub mod references;

pub use base::{Base, DERNIER, MIGRATIONS, Migration, Sql};
