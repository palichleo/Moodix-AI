//! Retrouver une ancienne conversation (format 16) : un index des mots, un passage par échange, tenu à jour dans la
//! transaction même où les messages s'écrivent. L'utilisateur, l'outil `recall` et l'indice donné au modèle cherchent
//! avec les mêmes mots.
//!
//! - `mots` : les mots d'une phrase, leur racine, la demande à l'index ;
//! - `index` : les passages d'une conversation, suivis à chaque écriture, et ceux d'avant remplis en fond ;
//! - `passages` : ce que l'index trouve, et une conversation rouverte par le numéro d'un de ses passages ;
//! - `extrait` : le bout d'un message où sont les mots cherchés ;
//! - `courants` : les mots de tous les jours, laissés de côté dans un grand historique ;
//! - `rarete` : les anciennes conversations dont un message reprend les mots rares ;
//! - `hasard` : celles que le hasard n'explique pas, la seule règle de l'indice ;
//! - `indices` : celles dites au modèle avec un message, gardées pour être redites à l'identique ;
//! - `souvenirs` : ceux qui répondent aux mêmes mots ;
//! - `vues` : ce que l'étape d'une recherche garde des conversations trouvées ou lues ;
//! - `citations` : ce que les autres conversations en gardaient, retiré quand elles s'effacent ou changent.
//!
//! Ne sortent jamais : les conversations des sous-agents (elles ne sont pas dans l'index), la corbeille et la conversation en
//! cours (écartées à la recherche).

pub mod citations;
mod courants;
pub mod extrait;
mod hasard;
pub mod index;
pub mod indices;
pub mod mots;
pub mod passages;
mod rarete;
pub mod souvenirs;
pub mod vues;

pub use rarete::{Ancienne, proches};

#[cfg(test)]
mod essais;
