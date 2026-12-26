//! Ce que l'ancien serveur faisait par JavaScript et qu'un texte envoyé ou dit doit refaire à l'identique, pour les
//! modèles distants : `short`, `slice`, ce qui est « vrai », `String(x)`, `textOf`. Le reste vient d'`axolithe_agent::json`,
//! `axolithe_agent::valeur` et `axolithe_core::json`.

use serde_json::Value;

pub use axolithe_agent::valeur::entier_sur;
pub use axolithe_core::json::{espace as blanc, longueur, sans_espaces_autour as sans_blancs};

/// Les `n` premières unités UTF-16 de `texte` (`slice(0, n)`), sans couper un caractère en deux.
pub fn debut(texte: &str, n: usize) -> &str {
    let mut unites = 0;
    for (position, c) in texte.char_indices() {
        unites += c.len_utf16();
        if unites > n {
            return &texte[..position];
        }
    }
    texte
}

/// `short` : les blancs réduits à une espace, le tout sans blancs autour, 300 unités au plus.
pub fn court(texte: &str) -> String {
    let mut reduit = String::with_capacity(texte.len());
    let mut dans_un_blanc = false;
    for c in texte.chars() {
        if blanc(c) {
            if !dans_un_blanc {
                reduit.push(' ');
            }
            dans_un_blanc = true;
        } else {
            reduit.push(c);
            dans_un_blanc = false;
        }
    }
    debut(sans_blancs(&reduit), 300).to_string()
}

/// `Boolean(valeur)`.
pub fn vrai(valeur: &Value) -> bool {
    axolithe_agent::valeur::vrai(Some(valeur))
}

/// `Boolean(objet?.cle)` : une clé absente est fausse.
pub fn vrai_de(objet: &Value, cle: &str) -> bool {
    objet.get(cle).is_some_and(vrai)
}

/// La demande permet-elle plusieurs appels d'outil par réponse (l'agent allumé) ? Sinon un seul est demandé et passé.
pub fn plusieurs_appels(corps: &Value) -> bool {
    corps.get("parallel_tool_calls") == Some(&Value::Bool(true))
}

/// `String(valeur)` pour ce qu'un service renvoie (texte, nombre, booléen) ; `null` et un objet comme JavaScript.
pub fn chaine(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null => "null".into(),
        Value::Bool(oui) => oui.to_string(),
        Value::Number(nombre) => nombre.to_string(),
        Value::Array(liste) => liste
            .iter()
            .map(|element| match element {
                Value::Null => String::new(),
                Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => {
                    chaine(element)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// Le texte d'un contenu de message (`textOf`) : un texte tel quel, les parties `text` d'une liste jointes par un
/// saut de ligne, rien sinon.
pub fn texte_du_contenu(contenu: Option<&Value>) -> String {
    match contenu {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
            .map(|partie| match partie.get("text") {
                None | Some(Value::Null) => String::new(),
                Some(texte) => chaine(texte),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Some(_) | None => String::new(),
    }
}

/// `JSON.stringify(a) === JSON.stringify(b)` : le même texte, clés dans le même ordre.
pub fn meme_json(a: &Value, b: &Value) -> bool {
    axolithe_agent::json::ecrire(a) == axolithe_agent::json::ecrire(b)
}

/// `JSON.parse(texte)` (l'ordre des clés de JavaScript est celui de l'écriture, `axolithe_agent::json::ecrire`).
pub use axolithe_agent::json::lire as lire_json;

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn court_comme_short() {
        assert_eq!(court("  un\n\t deux\u{feff} trois  "), "un deux trois");
        assert_eq!(court(&"é".repeat(400)).chars().count(), 300);
        // Un caractère de deux unités n'est jamais coupé en deux.
        assert_eq!(longueur(&court(&format!("{}🙂", "a".repeat(299)))), 299);
        assert_eq!(court("a\u{85}b"), "a\u{85}b", "U+0085 n'est pas un blanc de JavaScript");
    }

    #[test]
    fn vrai_comme_boolean() {
        for (valeur, attendu) in [
            (json!(null), false),
            (json!(0), false),
            (json!(0.0), false),
            (json!(""), false),
            (json!("0"), true),
            (json!([]), true),
            (json!({}), true),
            (json!(2), true),
        ] {
            assert_eq!(vrai(&valeur), attendu, "{valeur}");
        }
        assert_eq!(chaine(&json!([1, null, "a"])), "1,,a");
        assert_eq!(entier_sur(Some(&json!(8192.0))), Some(8192));
        assert_eq!(entier_sur(Some(&json!(1.5))), None);
    }
}
