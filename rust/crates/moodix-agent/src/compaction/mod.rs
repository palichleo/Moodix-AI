//! L'allègement du contexte : ce que le modèle relit d'une longue conversation, rendu plus court quand sa fenêtre
//! va déborder. Fonctions pures : la conversation gardée et l'écran ne changent jamais, seule la vue du modèle.
//!
//! - `estimation` : la taille d'un message ou d'une demande, sans le modèle ;
//! - `suivi` : ce que les comptes du modèle apprennent d'une conversation (le facteur qui corrige l'estimation, le
//!   fixe, le plus grand ajout d'un passage) ;
//! - `budget` : la place, le seuil où l'on allège et la cible ;
//! - `vue` : la conversation telle que le modèle la relit, ce que chaque message garde de son allègement appliqué ;
//! - `alleger` : l'arbre d'un allègement, niveau par niveau (`niveau_un` : ce qui ne perd rien ; `niveau_deux` : les
//!   vieux résultats d'outils ; `niveau_trois` : les réflexions des anciennes réponses), sur les appels de la
//!   conversation (`groupes`) ;
//! - `niveau_quatre` et `cadre` : le début de la conversation remplacé par un résumé, ce que Moodix en recopie
//!   lui-même, et le texte du modèle (`resume`, sa consigne et la lecture de sa réponse) ;
//! - `rythme` : par lots, ou le niveau 1 à chaque passage quand le moteur relit tout de toute façon.

pub mod alleger;
pub mod budget;
pub mod cadre;
pub mod estimation;
pub mod groupes;
pub mod niveau_deux;
pub mod niveau_quatre;
pub mod niveau_trois;
pub mod niveau_un;
pub mod resume;
pub mod rythme;
pub mod suivi;
pub mod vue;
