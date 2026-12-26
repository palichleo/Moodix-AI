//! Le web pour l'agent. `page` : une page reçue devenue texte (son jeu de caractères, son titre, son icône, son
//! contenu en markdown). `lire` : l'outil `webfetch`. La requête elle-même, gardée de cet ordinateur et du réseau de
//! la maison, est celle d'`axolithe_net::toile`.

pub mod chercher;
pub mod icone;
pub mod lire;
pub mod page;

pub use axolithe_net::exa::Exa;
pub use icone::site;

pub use axolithe_net::toile::Toile;

/// De quoi lire une page du web.
pub struct Lecture {
    pub toile: Toile,
    /// Où garder l'icône de chaque site lu ; rien : aucune n'est cherchée.
    pub icones: Option<std::path::PathBuf>,
}

impl From<Toile> for Lecture {
    /// Sans icônes.
    fn from(toile: Toile) -> Self {
        Lecture { toile, icones: None }
    }
}
