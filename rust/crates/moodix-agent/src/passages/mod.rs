//! Les passages dédiés du modèle de chat : une demande à part de la conversation, avec sa propre consigne, et la
//! lecture de sa réponse. Chaque passage est fait de deux fonctions pures, la demande (le corps envoyé, au caractère
//! près comme l'ancien serveur l'écrivait) et la lecture (vérifiée, refusée avec les mots d'origine) ; l'appel du
//! modèle passe par `Demander`, que la boucle de l'agent et les fournisseurs implémentent.

// pub mod arrangeur;
pub mod demande;
// pub mod maquette;
// pub mod orbite;
// pub mod plan;
// pub mod refaire;
// pub mod refilm;
// pub mod scene;
pub mod studio;
pub mod texte;
pub mod titre;
// pub mod video;

#[cfg(test)]
pub(crate) mod essais_communs;

pub use demande::{Demander, Echec, EtatModele, Reponse};
