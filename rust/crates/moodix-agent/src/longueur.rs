//! La longueur d'un clip que le modèle a inventée (`inventedLength` de lib/tool-runtime.mjs) : l'utilisateur a écrit
//! dans cette conversation, et rien de ce qu'il a écrit ne parle d'une longueur (aucun nombre autre que ceux qui
//! nomment une référence, une prise, un format, une taille, un facteur ou un modèle ; aucun mot de temps ou de
//! longueur). Un modèle à qui l'on demande « la longueur demandée, ou null » répond quand même un nombre.

use serde_json::Value;

use crate::motif;
use crate::motifs::{remplacer_tout, trouve};
use crate::valeur::{texte, vrai};

/// `\b` de JavaScript, en ASCII : la limite entre `[A-Za-z0-9_]` et le reste.
const LIMITE: &str = r"(?:(?<=[A-Za-z0-9_])(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]))";

/// Un motif de JavaScript dont chaque `\b` est celui de JavaScript.
fn avec_limites(source: &str) -> String {
    source.replace(r"\b", LIMITE)
}

/// L'unité d'une durée après son nombre (`UNIT` de lib/cited-resources.mjs).
const UNITE: &str = r"\s*(?:s|sec|secs|secondes?|seconds?|min|mn|minutes?)\b";

/// Les nombres qui suivent un premier nommé (`listed` de lib/cited-resources.mjs).
fn listes(chiffres: usize) -> String {
    let nombre = format!(r"(?:n°|#)?\s*\d{{1,{chiffres}}}\b(?!{UNITE}|\s*[:/×*]\s*\d|\s*x\s*\d|\.\d)");
    format!(r"(?:(?:\s*,\s*{nombre})*\s*(?:,\s*)?(?:et|and|&)\s*{nombre})*")
}

motif!(
    indice_de_longueur,
    avec_limites(
        r"\d|\b(?:sec(?:onde)?s?|seconds?|min(?:ute)?s?|dur[ée]e|longueur|(?<!\b(?:le|au|du) )long(?:ue)?s?|courtes?|courts|(?:plus|tr[èe]s|trop|assez|moins|aussi|si|clip|film|plan|extrait|format) court|court[- ]m[ée]trage|bref|br[èe]ve|length|duration|short|longer|shorter|brief)\b"
    ),
    "i"
);
motif!(
    reference_nommee,
    avec_limites(&format!(
        r"#?\br[ée]f(?:[ée]rence)?s?\s*(?:n°|#)?\s*\d{{1,4}}\b{}",
        listes(4)
    )),
    "gi"
);
motif!(
    prise_nommee,
    avec_limites(&format!(r"\b(?:prise|take)s?\s*(?:n°|#)?\s*\d{{1,7}}\b{}", listes(7))),
    "gi"
);
motif!(
    format_nomme,
    avec_limites(&format!(
        r"\b(?:{})\b",
        crate::catalogue::FORMATS
            .iter()
            .map(|format| format.replace(':', r"\s*[:/]\s*"))
            .collect::<Vec<_>>()
            .join("|")
    )),
    "g"
);
motif!(taille_nommee, avec_limites(r"\b\d{2,5}\s*[x×*]\s*\d{2,5}\b"), "gi");
motif!(k_nomme, avec_limites(r"\b\d{1,2}\s?k\b"), "gi");
motif!(p_nomme, avec_limites(r"\b\d{3,4}\s?p\b"), "gi");
motif!(
    facteur_nomme,
    avec_limites(r"(?<![\p{L}\d])[x×]\s?\d{1,2}\b|\b\d{1,2}\s?[x×](?![\p{L}\d])"),
    "gi"
);
motif!(
    modele_nomme,
    avec_limites(&format!(
        r"\b(?:ltx|minimax|krea|moss|scail|wan|qwen|flux|seedvr|esrgan)(?:[\s-]*(?:h|v)?\d+(?:[.,]\d+)?(?!{UNITE}))?\b"
    )),
    "gi"
);
motif!(version_h, avec_limites(r"\bh\d\b"), "gi");

/// Le texte sans ce qui tient un nombre sans parler de longueur (`withoutNames`).
fn sans_noms(texte_: &str) -> String {
    let motifs = [
        reference_nommee(),
        prise_nommee(),
        format_nomme(),
        taille_nommee(),
        k_nomme(),
        p_nomme(),
        facteur_nomme(),
        modele_nomme(),
        version_h(),
    ];
    motifs
        .into_iter()
        .fold(texte_.to_string(), |reste, motif| remplacer_tout(motif, &reste, " "))
}

/// Si un texte parle d'une longueur (`LENGTH_HINT.test(withoutNames(texte))`).
pub fn parle_de_longueur(texte_: &str) -> bool {
    trouve(indice_de_longueur(), &sans_noms(texte_))
}

/// Ce qu'un message dit, en texte (`content` ou ses morceaux de texte).
fn dit(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(texte_)) => texte_.clone(),
        Some(Value::Array(morceaux)) => morceaux
            .iter()
            .map(|morceau| texte(Some(morceau), "text").unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        Some(_) | None => String::new(),
    }
}

/// Si le modèle a inventé la longueur d'un clip (`inventedLength`) : l'utilisateur a écrit, et rien de ce qui a été
/// écrit (par lui, ou par le modèle dans un message sans appel, auquel il a répondu) ne parle d'une longueur.
pub fn longueur_inventee(messages: &[Value]) -> bool {
    let ecrits: Vec<&Value> = messages
        .iter()
        .filter(|message| {
            let role = texte(Some(message), "role");
            (role == Some("user") && !vrai(message.get("internal")))
                || (role == Some("assistant")
                    && message
                        .get("tool_calls")
                        .and_then(Value::as_array)
                        .is_none_or(Vec::is_empty))
        })
        .collect();
    ecrits
        .iter()
        .any(|message| texte(Some(message), "role") == Some("user"))
        && !ecrits.iter().any(|message| parle_de_longueur(&dit(message)))
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn chaque_motif_se_compile() {
        assert!(!sans_noms("x").is_empty());
        assert!(parle_de_longueur("5 s"));
    }

    #[test]
    fn ce_qui_nomme_n_est_pas_une_longueur() {
        assert!(!parle_de_longueur("anime #ref1"));
        assert!(!parle_de_longueur("les prises 3, 4 et 5"));
        assert!(!parle_de_longueur("en 9:16, sur LTX 2.5"));
        assert!(!parle_de_longueur("en 1152 × 2048, 4K, 1080p, x2"));
        assert!(!parle_de_longueur("un chien qui court le long de la plage"));
        assert!(parle_de_longueur("sur ltx 8 s"));
        assert!(parle_de_longueur("la ref 1 et 8 s"));
        assert!(parle_de_longueur("un plan court"));
        assert!(parle_de_longueur("une durée de dix secondes"));
    }

    #[test]
    fn une_longueur_dite_par_le_modele_et_acceptee_n_est_pas_inventee() {
        let user = |t: &str| json!({ "role": "user", "content": t });
        assert!(longueur_inventee(&[user("anime la prise 3")]));
        assert!(!longueur_inventee(&[user("anime la prise 3 en 8 s")]));
        assert!(!longueur_inventee(&[
            json!({ "role": "assistant", "content": "Je propose 10 secondes ?" }),
            user("oui"),
        ]));
        assert!(!longueur_inventee(&[]));
    }
}
