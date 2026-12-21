//! Le web pour l'agent. `page` : une page reçue devenue texte (son jeu de caractères, son titre, son icône, son
//! contenu en markdown). `lire` : l'outil `webfetch`. La requête elle-même, gardée de cet ordinateur et du réseau de
//! la maison, est celle de `moodix_net::toile`.

pub mod chercher;
pub mod icone;
pub mod lire;
pub mod page;

pub use icone::site;
pub use moodix_net::exa::Exa;

pub use moodix_net::toile::Toile;
