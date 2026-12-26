//! Axolithe, la boucle d'une demande au serveur (`sendMessage` de public/app.js et `/api/chat` de server.mjs) : le
//! tour, ses états fermés, enregistré avant chaque effet et repris après un arrêt ; le modèle qui répond (local ou
//! distant, par `axolithe_distants::Fournisseur`) ; ce qu'il lit et ce qu'il fait.
//!
//! Le texte envoyé au modèle se construit dans `axolithe-agent` (fonctions pures) ; ici, ce qu'il faut lire pour lui
//! (la base), l'appeler, lire sa réponse et en faire les effets.
//!
//! Dépend d'`axolithe-core`, `axolithe-store`, `axolithe-agent`, `axolithe-distants`, `axolithe-engines`.

pub mod accords;
pub mod agent;
pub mod anciennes;
pub mod appels;
pub mod bilan;
pub mod changements;
pub mod compaction;
pub mod conduite;
pub mod contexte;
pub mod creations;
pub mod demande_de_creation;
pub mod etapes;
pub mod evenement;
pub mod film;
pub mod lectures;
pub mod local;
pub mod maquettes;
pub mod notes;
pub mod passage;
pub mod relire;
pub mod repete;
pub mod taches;
pub mod tour;
pub mod vitesses;
pub mod vues;
