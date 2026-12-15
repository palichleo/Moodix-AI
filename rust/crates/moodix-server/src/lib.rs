//! Moodix, le serveur : il écoute sur 127.0.0.1 seulement, sert la page et les routes de l'ancien serveur (mêmes
//! chemins, mêmes formes JSON), dit à la page ce qui change (fil d'événements), et assemble toutes les parties.
//!
//! Chaque domaine a son fichier de routes (`routes/<domaine>.rs`) : ses routes portées, et la liste de celles qui
//! ne le sont pas encore (`NON_PORTEES`), qui répondent 501 avec le code `route-non-portee`. Porter une route,
//! c'est l'ajouter dans `routes()` et la retirer de `NON_PORTEES` du même fichier.
//!
//! Dépend de toutes les parties.

mod controle;
mod corps;
mod etat;
mod fichier_servi;
mod inventaire;
mod page;
mod reponse;
mod routes;
pub mod securite;
mod serveur;

pub use controle::{DemandeDeRelance, ReglesControle, Relanceur};
pub use etat::Etat;
pub use serveur::{ChoixCoffre, Lance, Options, identite, lancer};

/// La mise en service d'un build de llama.cpp installé, appelée par l'installation ; donnée aux essais, qui n'ont
/// pas de GitHub à qui demander un build.
pub use routes::llama::mettre_en_service;
