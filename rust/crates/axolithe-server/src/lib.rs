//! Axolithe, le serveur : il écoute sur 127.0.0.1 seulement, sert la page et les routes de l'ancien serveur (mêmes
//! chemins, mêmes formes JSON), dit à la page ce qui change (fil d'événements), et assemble toutes les parties.
//!
//! Chaque domaine a son fichier de routes (`routes/<domaine>.rs`) ; ce qu'aucune route ne prend : `ailleurs.rs`.
//!
//! Dépend de toutes les parties.

mod ailleurs;
mod client;
mod controle;
mod corps;
mod etat;
mod fichier_servi;
mod page;
mod reponse;
mod routes;
pub mod securite;
mod serveur;

pub use axolithe_outils::pdf::{SOUS_COMMANDE as LIRE_PDF, lire_a_part as lire_un_pdf};

pub use controle::{DemandeDeRelance, ReglesControle, Relanceur};
pub use etat::Etat;
pub use serveur::{ChoixCoffre, Lance, Options, identite, installation, lancer};

/// La vitrine des maquettes d'une conversation, donnée aux essais : l'outil `preview` y montre et y fait vérifier les siennes.
pub use routes::apercus::POLITIQUE as POLITIQUE_D_UNE_MAQUETTE;
pub use routes::apercus::dessins::VitrineDuServeur;
/// La mise en service d'un build de llama.cpp installé, appelée par l'installation ; donnée aux essais, qui n'ont
/// pas de GitHub à qui demander un build.
pub use routes::llama::mettre_en_service;
