//! La question d'Axolithe sur une proposition (lib/proposal-question.mjs) : une phrase (`question`, argument des
//! outils de création), posée au-dessus de « Générer ». Une seule par proposition.

use serde_json::Value;

use crate::catalogue::{QUESTION_MAX, QUESTIONNES};
use crate::valeur::{champ, ecrit_par_l_utilisateur, role_est, texte};

/// La question qu'un appel pose, telle qu'elle peut être montrée ; '' sans question (`questionIn`).
pub fn question_de(appel: &Value) -> String {
    let fonction = champ(Some(appel), "function");
    if !texte(fonction, "name").is_some_and(|nom| QUESTIONNES.contains(&nom)) {
        return String::new();
    }
    let arguments = match champ(fonction, "arguments") {
        None | Some(Value::Null) => String::new(),
        autre => crate::valeur::dit(autre),
    };
    let lus = crate::json::lire(&arguments).filter(|lus| lus.is_object() || lus.is_array());
    let Some(posee) = texte(lus.as_ref(), "question") else {
        return String::new();
    };
    let dite = crate::avis::espaces_simples(posee);
    let dite = axolithe_store::js::sans_espaces_autour(&dite);
    if !dite.is_empty() && axolithe_store::js::longueur(dite) <= QUESTION_MAX {
        dite.to_string()
    } else {
        String::new()
    }
}

/// Si la proposition à laquelle l'utilisateur vient de répondre posait déjà une question (`questionAsked`).
pub fn question_deja_posee(messages: &[Value]) -> bool {
    let Some(dernier) = messages.iter().rposition(ecrit_par_l_utilisateur) else {
        return false;
    };
    for message in messages[..dernier].iter().rev() {
        if ecrit_par_l_utilisateur(message) {
            return false;
        }
        let appels = crate::valeur::liste(Some(message), "tool_calls");
        if role_est(message, "assistant") && !appels.is_empty() {
            return appels.iter().any(|appel| !question_de(appel).is_empty());
        }
    }
    false
}

/// La question à mettre avec cet appel, ou '' (`questionFor`).
pub fn question_pour(messages: &[Value], appel: &Value) -> String {
    if question_deja_posee(messages) {
        String::new()
    } else {
        question_de(appel)
    }
}
