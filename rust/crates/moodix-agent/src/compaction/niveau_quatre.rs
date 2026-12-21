//! Le niveau 4 de l'allègement : le début de la conversation remplacé, pour le modèle, par un résumé (le cadre de
//! `cadre`, et le texte du modèle quand il en a écrit un). Ici, où couper : la suite gardée telle quelle commence à
//! une borne sûre (un message de l'utilisateur ou de Moodix, jamais un résultat d'outil), le plus tôt possible tant
//! qu'elle tient dans sa place, jamais après le passage en cours ni avant un résumé déjà fait.

use serde_json::Value;

use moodix_store::allege::Allege;

use super::estimation;
use super::groupes::passage_en_cours;
use super::vue::vue;
use crate::valeur::{ecrit_par_l_utilisateur, role_est};

/// Le dernier message qui porte un résumé (tout ce qui le précède est déjà résumé) ; rien sans résumé.
pub fn dernier_resume(messages: &[Value]) -> Option<usize> {
    messages.iter().rposition(|m| Allege::de(m).resume.is_some())
}

/// Le premier message gardé tel quel, la suite tenant dans `place` jetons (corrigés) ; rien quand il n'y a rien de
/// nouveau à résumer.
pub fn coupe(messages: &[Value], place: u64, corrige: &dyn Fn(u64) -> u64) -> Option<usize> {
    let protege = passage_en_cours(messages);
    let deja = dernier_resume(messages).unwrap_or(0);
    let borne = |rang: &usize| {
        let message = &messages[*rang];
        ecrit_par_l_utilisateur(message) || role_est(message, "assistant")
    };
    let bornes: Vec<usize> = (deja + 1..=protege.min(messages.len().saturating_sub(1)))
        .filter(borne)
        .collect();
    let tient = |rang: &&usize| corrige(estimation::messages(&vue(&messages[**rang..]))) <= place;
    bornes.iter().find(tient).or(bornes.last()).copied()
}

#[cfg(test)]
mod essais;
