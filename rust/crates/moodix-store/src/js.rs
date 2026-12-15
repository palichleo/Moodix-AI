//! Ce que l'ancien serveur mesurait à la façon de JavaScript, et qui décide d'un refus ou d'une forme gardée :
//! la longueur d'un texte (en unités UTF-16), ses espaces, l'arrondi au millième, les nombres écrits en JSON.
//! Refaits ici pour que la même donnée soit acceptée ou refusée comme avant.

use serde_json::Value;

/// Un identifiant de Moodix : un UUID en minuscules (`/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/`).
pub fn est_uuid(texte: &str) -> bool {
    let octets = texte.as_bytes();
    octets.len() == 36
        && octets.iter().enumerate().all(|(rang, octet)| match rang {
            8 | 13 | 18 | 23 => *octet == b'-',
            _ => octet.is_ascii_digit() || (b'a'..=b'f').contains(octet),
        })
}

/// Un projet : « inbox » (Conversations) ou l'identifiant d'un projet (`projectId` de lib/projects.mjs).
pub fn projet_valide(texte: &str) -> bool {
    texte == "inbox" || est_uuid(texte)
}

/// La longueur d'un texte comme JavaScript la compte (`text.length`).
pub fn longueur(texte: &str) -> usize {
    texte.encode_utf16().count()
}

/// Un espace pour JavaScript (`\s`, et ce que `trim()` retire).
pub fn espace(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `text.trim()`.
pub fn sans_espaces_autour(texte: &str) -> &str {
    texte.trim_matches(espace)
}

/// `text.replace(/\s+/g, ' ').trim()`.
pub fn espaces_reduits(texte: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    let mut dans_espace = false;
    for c in texte.chars() {
        if espace(c) {
            dans_espace = true;
        } else {
            if dans_espace && !sortie.is_empty() {
                sortie.push(' ');
            }
            dans_espace = false;
            sortie.push(c);
        }
    }
    sortie
}

/// `Math.round(valeur)` : l'entier le plus proche, une moitié vers le haut.
pub fn arrondi(valeur: f64) -> f64 {
    let bas = valeur.floor();
    if valeur - bas >= 0.5 { bas + 1.0 } else { bas }
}

/// `Math.round(valeur * 1000) / 1000`.
pub fn au_millieme(valeur: f64) -> f64 {
    arrondi(valeur * 1000.0) / 1000.0
}

/// `Math.round(valeur * 100) / 100`.
pub fn au_centieme(valeur: f64) -> f64 {
    arrondi(valeur * 100.0) / 100.0
}

/// Un nombre écrit en JSON comme JavaScript l'écrit : `5` et non `5.0`.
pub fn nombre(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9_007_199_254_740_992.0 {
        // Entier exact sous 2^53 : la conversion ne perd rien.
        Value::from(valeur as i64)
    } else {
        serde_json::Number::from_f64(valeur).map_or(Value::Null, Value::Number)
    }
}

/// Un nombre dit dans une phrase comme JavaScript l'écrit (`0.1`, `600`).
pub fn nombre_dit(valeur: f64) -> String {
    nombre(valeur).to_string()
}

/// Un nombre JSON fini (`typeof value === 'number' && Number.isFinite(value)`).
pub fn fini(valeur: Option<&Value>) -> Option<f64> {
    valeur.and_then(Value::as_f64).filter(|nombre| nombre.is_finite())
}

/// Un entier JSON (`Number.isInteger`), y compris écrit `5.0`.
pub fn entier(valeur: Option<&Value>) -> Option<i64> {
    let nombre = fini(valeur)?;
    (nombre.fract() == 0.0 && nombre.abs() < 9_007_199_254_740_992.0).then_some(nombre as i64)
}

/// `decodeURIComponent`, ou rien là où il lèverait une erreur.
pub fn decoder_uri(texte: &str) -> Option<String> {
    let octets = texte.as_bytes();
    let mut sortie = Vec::with_capacity(octets.len());
    let mut rang = 0;
    while rang < octets.len() {
        if octets[rang] == b'%' {
            let paire = octets.get(rang + 1..rang + 3)?;
            let texte = std::str::from_utf8(paire).ok()?;
            sortie.push(u8::from_str_radix(texte, 16).ok()?);
            rang += 3;
        } else {
            sortie.push(octets[rang]);
            rang += 1;
        }
    }
    String::from_utf8(sortie).ok()
}

/// Une valeur vraie pour JavaScript (`!!valeur`).
pub fn vrai(valeur: Option<&Value>) -> bool {
    match valeur {
        None | Some(Value::Null) => false,
        Some(Value::Bool(oui)) => *oui,
        Some(Value::Number(nombre)) => nombre.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(texte)) => !texte.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `JSON.stringify(valeur).length`.
pub fn longueur_json(valeur: &Value) -> usize {
    longueur(&valeur.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_mesures_sont_celles_de_javascript() {
        assert!(est_uuid("11111111-1111-4111-8111-111111111111"));
        assert!(!est_uuid("11111111-1111-4111-8111-11111111111A"));
        assert!(projet_valide("inbox") && !projet_valide("../x"));
        assert_eq!(longueur("été😀"), 5);
        assert_eq!(sans_espaces_autour("\u{A0} Mia \u{FEFF}"), "Mia");
        assert_eq!(espaces_reduits("  The  \n Keeper "), "The Keeper");
        assert_eq!(au_millieme(0.1 + 0.2), 0.3);
        assert_eq!(au_millieme(1.083 - 0.983), 0.1);
        assert_eq!(arrondi(-0.5), 0.0);
        assert_eq!(arrondi(2.5), 3.0);
        assert_eq!(nombre(5.0), json!(5));
        assert_eq!(nombre(0.5).to_string(), "0.5");
        assert_eq!(nombre_dit(0.1), "0.1");
        assert_eq!(decoder_uri("Mia%20de%20face.png").as_deref(), Some("Mia de face.png"));
        assert_eq!(decoder_uri("%C3%A9t%C3%A9").as_deref(), Some("été"));
        assert_eq!(decoder_uri("%E0%A4%A"), None);
        assert_eq!(decoder_uri("%FF"), None);
        assert_eq!(entier(Some(&json!(3.0))), Some(3));
        assert_eq!(entier(Some(&json!(3.5))), None);
    }
}
