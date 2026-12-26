//! Les appels d'outils d'une conversation et leurs résultats, et ce qui ne s'allège jamais : le passage en cours (le
//! dernier appel, ses résultats et ce qui les suit).

use serde_json::Value;

use crate::valeur::role_est;

/// Un appel d'outil vu dans la conversation.
#[derive(Debug, Clone, PartialEq)]
pub struct Appel {
    /// Le message d'Axolithe qui l'a fait.
    pub message: usize,
    pub nom: String,
    /// Ses arguments, lus ; `Null` quand ils ne se lisent pas.
    pub arguments: Value,
    /// Le message de son résultat, s'il en a un.
    pub resultat: Option<usize>,
}

impl Appel {
    /// Un argument texte.
    pub fn texte(&self, cle: &str) -> Option<&str> {
        self.arguments.get(cle).and_then(Value::as_str)
    }

    /// Le résultat dit une réussite (un outil d'agent commence son échec par « Error: »).
    pub fn reussi(&self, messages: &[Value]) -> bool {
        self.resultat
            .and_then(|rang| messages.get(rang))
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .is_some_and(|texte| !texte.trim_start().starts_with("Error"))
    }
}

/// Les appels d'outils, dans l'ordre où ils ont été faits.
pub fn appels(messages: &[Value]) -> Vec<Appel> {
    let mut trouves = Vec::new();
    for (rang, message) in messages.iter().enumerate() {
        if !role_est(message, "assistant") {
            continue;
        }
        for appel in message
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let id = appel.get("id").and_then(Value::as_str).unwrap_or_default();
            let nom = appel
                .pointer("/function/name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let arguments = appel
                .pointer("/function/arguments")
                .and_then(Value::as_str)
                .and_then(crate::json::lire)
                .unwrap_or(Value::Null);
            // Parmi ceux qui le suivent aussitôt : plus loin, le même identifiant est celui d'un autre appel.
            let resultat = messages[rang + 1..]
                .iter()
                .take_while(|m| role_est(m, "tool"))
                .position(|m| m.get("tool_call_id").and_then(Value::as_str) == Some(id))
                .map(|ecart| rang + 1 + ecart);
            trouves.push(Appel {
                message: rang,
                nom: nom.to_string(),
                arguments,
                resultat,
            });
        }
    }
    trouves
}

/// Le premier message du passage en cours, jamais allégé : le dernier message d'Axolithe et tout ce qui le suit.
/// Sans message d'Axolithe après le dernier message de l'utilisateur, ce message-là et la suite.
pub fn passage_en_cours(messages: &[Value]) -> usize {
    let dernier_ecrit = messages.iter().rposition(de_l_utilisateur).unwrap_or(0);
    messages
        .iter()
        .rposition(|m| role_est(m, "assistant"))
        .filter(|rang| *rang > dernier_ecrit)
        .unwrap_or(dernier_ecrit)
}

/// Le premier message du travail en cours : ce qui suit la dernière réponse finie d'Axolithe (des mots, aucun appel). Ce que
/// le modèle y a lu et pensé n'est encore écrit nulle part.
pub fn travail_en_cours(messages: &[Value]) -> usize {
    let finie = |m: &Value| {
        role_est(m, "assistant")
            && m.get("content")
                .and_then(Value::as_str)
                .is_some_and(|mots| !mots.trim().is_empty())
            && m.get("tool_calls").and_then(Value::as_array).is_none_or(Vec::is_empty)
    };
    messages.iter().rposition(finie).map_or(0, |rang| rang + 1)
}

/// Ce message vient-il vraiment de l'utilisateur (ses mots, ses images) ? Le seul endroit où l'allègement le décide :
/// un message de rôle utilisateur ajouté par Axolithe (une image lue, une note interne, demain le rapport d'un
/// sous-agent) n'en est pas un. Il n'est jamais recopié comme ses mots dans un résumé, et peut être allégé.
pub fn de_l_utilisateur(message: &Value) -> bool {
    crate::valeur::ecrit_par_l_utilisateur(message)
}

/// Un chemin tel que deux appels le comparent : barres obliques, sans `./` en tête ni espaces autour.
pub fn chemin(texte: &str) -> String {
    let mut chemin = texte.trim().replace('\\', "/");
    while let Some(reste) = chemin.strip_prefix("./") {
        chemin = reste.to_string();
    }
    chemin
}

#[cfg(test)]
mod essais;
