//! Ce que l'ancien serveur mesurait à la façon de JavaScript, et qui décide d'un refus ou d'une forme gardée :
//! la longueur d'un texte (en unités UTF-16), ses espaces, l'arrondi au millième, les nombres écrits en JSON.
//! Refaits ici pour que la même donnée soit acceptée ou refusée comme avant.

pub use axolithe_core::json::{entier, espace, fini, longueur, nombre, sans_espaces_autour, vrai};
use serde_json::Value;

/// Un identifiant d'Axolithe : un UUID en minuscules (`/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/`).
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

/// Un nombre dit dans une phrase comme JavaScript l'écrit (`0.1`, `600`).
pub fn nombre_dit(valeur: f64) -> String {
    nombre(valeur).to_string()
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

/// `JSON.stringify(valeur).length`.
pub fn longueur_json(valeur: &Value) -> usize {
    longueur(&axolithe_core::json::ecrire(valeur))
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
