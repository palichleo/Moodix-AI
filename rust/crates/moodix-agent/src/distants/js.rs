//! Ce que l'ancien serveur faisait par JavaScript et qu'un texte envoyé ou dit doit refaire à l'identique : les
//! blancs de `\s`, `short`, ce qui est « vrai », `String(x)`, l'ordre des clés d'un `JSON.parse`, les longueurs
//! comptées en unités UTF-16.

use serde_json::{Map, Value};

/// Un blanc de `\s` et de `trim()` en JavaScript (sans U+0085, que Rust compte, avec U+FEFF, qu'il ne compte pas).
pub fn blanc(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0b}' | '\u{0c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// `texte.trim()`.
pub fn sans_blancs(texte: &str) -> &str {
    texte.trim_matches(blanc)
}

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

/// La longueur de `texte` en unités UTF-16 (`length`).
pub fn longueur(texte: &str) -> usize {
    texte.encode_utf16().count()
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
    match valeur {
        Value::Null => false,
        Value::Bool(oui) => *oui,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `Boolean(objet?.cle)` : une clé absente est fausse.
pub fn vrai_de(objet: &Value, cle: &str) -> bool {
    objet.get(cle).is_some_and(vrai)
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

/// `Number.isSafeInteger(valeur)` (et `Number.isInteger` pour ce qui se compte), sa valeur : un entier écrit `8192.0` compte.
pub fn entier_sur(valeur: Option<&Value>) -> Option<i64> {
    const SUR: f64 = 9_007_199_254_740_991.0;
    let nombre = valeur?.as_number()?;
    if let Some(entier) = nombre.as_i64() {
        return (entier.unsigned_abs() <= SUR as u64).then_some(entier);
    }
    let reel = nombre.as_f64()?;
    (reel.fract() == 0.0 && reel.abs() <= SUR).then_some(reel as i64)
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

/// Un nom de clé qu'un objet JavaScript range avant les autres (un indice de tableau : « 0 », « 12 »).
fn indice(cle: &str) -> Option<u32> {
    if cle == "0" {
        return Some(0);
    }
    if cle.starts_with('0') || cle.is_empty() || !cle.bytes().all(|octet| octet.is_ascii_digit()) {
        return None;
    }
    cle.parse::<u32>().ok().filter(|n| *n < u32::MAX)
}

/// Une valeur telle que `JSON.parse` la rend : dans chaque objet, les clés qui sont des indices d'abord, en ordre
/// croissant, puis les autres dans leur ordre.
pub fn ordre_js(valeur: Value) -> Value {
    match valeur {
        Value::Object(objet) => {
            let mut indices: Vec<(u32, String, Value)> = Vec::new();
            let mut autres = Map::new();
            for (cle, element) in objet {
                let element = ordre_js(element);
                match indice(&cle) {
                    Some(n) => indices.push((n, cle, element)),
                    None => {
                        autres.insert(cle, element);
                    }
                }
            }
            indices.sort_by_key(|(n, _, _)| *n);
            let mut rangee = Map::new();
            for (_, cle, element) in indices {
                rangee.insert(cle, element);
            }
            for (cle, element) in autres {
                rangee.insert(cle, element);
            }
            Value::Object(rangee)
        }
        Value::Array(liste) => Value::Array(liste.into_iter().map(ordre_js).collect()),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => autre,
    }
}

/// `JSON.stringify(a) === JSON.stringify(b)` : le même texte, clés dans le même ordre.
pub fn meme_json(a: &Value, b: &Value) -> bool {
    serde_json::to_string(a).ok() == serde_json::to_string(b).ok()
}

/// `JSON.parse(texte)`, avec l'ordre des clés qu'il donne.
pub fn lire_json(texte: &str) -> Option<Value> {
    serde_json::from_str(texte).ok().map(ordre_js)
}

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
    fn json_parse_range_les_indices_d_abord() {
        let lu = lire_json(r#"{"b":1,"10":2,"a":{"2":0,"z":1,"1":2},"01":3,"0":4}"#).unwrap();
        assert_eq!(
            serde_json::to_string(&lu).unwrap(),
            r#"{"0":4,"10":2,"b":1,"a":{"1":2,"2":0,"z":1},"01":3}"#
        );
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
