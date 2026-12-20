//! L'allègement du contexte : ce que le modèle relit d'une longue conversation, rendu plus court quand sa fenêtre
//! va déborder. Fonctions pures : la conversation gardée et l'écran ne changent jamais, seule la vue du modèle.
//!
//! - `estimation` : la taille d'un message ou d'une demande, sans le modèle ;
//! - `suivi` : ce que les comptes du modèle apprennent d'une conversation (le facteur qui corrige l'estimation, le
//!   fixe, le plus grand ajout d'un passage) ;
//! - `budget` : la place, le seuil où l'on allège et la cible ;
//! - `vue` : la conversation telle que le modèle la relit, ce que chaque message garde de son allègement appliqué.

pub mod budget;
pub mod estimation;
pub mod suivi;
pub mod vue;
