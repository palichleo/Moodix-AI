//! Le JSON écrit par JavaScript, lu par Rust. `JSON.stringify` écrit un demi-caractère seul (la moitié d'un émoji
//! coupé par `slice`) sous la forme `\ud83c`, et `JSON.parse` le relit ; `serde_json` le refuse, et avec lui tout le
//! texte. Ici, un tel demi-caractère devient « � » (U+FFFD), comme partout où Rust ne peut pas le garder ; le reste
//! est lu tel quel.

use std::borrow::Cow;

use serde_json::Value;

/// Un texte JSON lu comme `JSON.parse` le lisait : un demi-caractère seul devient « � ».
pub fn lire(octets: &[u8]) -> serde_json::Result<Value> {
    match serde_json::from_slice(octets) {
        Ok(valeur) => Ok(valeur),
        Err(erreur) => match sans_demi_caracteres(octets) {
            Cow::Owned(repare) => serde_json::from_slice(&repare),
            Cow::Borrowed(_) => Err(erreur),
        },
    }
}

/// La valeur d'un échappement `\uXXXX` qui commence à `rang` (sur la barre oblique), s'il y en a un.
fn unite(octets: &[u8], rang: usize) -> Option<u16> {
    let suite = octets.get(rang..rang + 6)?;
    if suite[0] != b'\\' || suite[1] != b'u' {
        return None;
    }
    let chiffres = std::str::from_utf8(&suite[2..]).ok()?;
    u16::from_str_radix(chiffres, 16).ok()
}

/// Le texte avec chaque `\uD800`–`\uDFFF` qui n'est pas dans une paire remplacé par `\ufffd` ; emprunté tel quel s'il
/// n'y en a pas.
fn sans_demi_caracteres(octets: &[u8]) -> Cow<'_, [u8]> {
    let mut sortie: Option<Vec<u8>> = None;
    let mut dans_un_texte = false;
    let mut rang = 0;
    while rang < octets.len() {
        let octet = octets[rang];
        if !dans_un_texte {
            dans_un_texte = octet == b'"';
            if let Some(sortie) = sortie.as_mut() {
                sortie.push(octet);
            }
            rang += 1;
            continue;
        }
        if octet == b'"' {
            dans_un_texte = false;
        }
        if octet != b'\\' {
            if let Some(sortie) = sortie.as_mut() {
                sortie.push(octet);
            }
            rang += 1;
            continue;
        }
        let longueur = match unite(octets, rang) {
            Some(0xD800..=0xDBFF) => match unite(octets, rang + 6) {
                Some(0xDC00..=0xDFFF) => 12,
                Some(_) | None => 0,
            },
            Some(0xDC00..=0xDFFF) => 0,
            Some(_) => 6,
            // Un autre échappement (`\"`, `\\`, `\n`…) : ses deux caractères.
            None => 2,
        };
        if longueur == 0 {
            sortie
                .get_or_insert_with(|| octets[..rang].to_vec())
                .extend_from_slice(br"\ufffd");
            rang += 6;
            continue;
        }
        let fin = (rang + longueur).min(octets.len());
        if let Some(sortie) = sortie.as_mut() {
            sortie.extend_from_slice(&octets[rang..fin]);
        }
        rang = fin;
    }
    match sortie {
        Some(sortie) => Cow::Owned(sortie),
        None => Cow::Borrowed(octets),
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn un_demi_caractere_seul_devient_un_caractere_de_remplacement() {
        // Ce que `JSON.stringify("ab\ud83c")` écrit, et une moitié basse seule.
        assert_eq!(lire(br#"{"t":"ab\ud83c"}"#).unwrap(), json!({ "t": "ab\u{fffd}" }));
        assert_eq!(
            lire(br#"["\udc00x", "\uD83C"]"#).unwrap(),
            json!(["\u{fffd}x", "\u{fffd}"])
        );
        // Deux hautes de suite : chacune seule.
        assert_eq!(lire(br#""\ud83c\ud83c""#).unwrap(), json!("\u{fffd}\u{fffd}"));
        // Une paire reste un caractère, une haute suivie d'une paire aussi.
        assert_eq!(lire(br#""\ud83c\udfac""#).unwrap(), json!("🎬"));
        assert_eq!(lire(br#""\ud83c\ud83c\udfac""#).unwrap(), json!("\u{fffd}🎬"));
        // Une barre oblique échappée n'ouvre pas d'échappement : `\\ud83c` est un texte.
        assert_eq!(lire(br#""\\ud83c""#).unwrap(), json!("\\ud83c"));
        assert_eq!(
            lire(br#"{"a\"":"\\","b":"\ud83c"}"#).unwrap(),
            json!({ "a\"": "\\", "b": "\u{fffd}" })
        );
    }

    #[test]
    fn un_texte_qui_n_est_pas_du_json_reste_refuse() {
        assert!(lire(b"{").is_err());
        assert!(lire(br#""\ud83c"#).is_err());
        assert!(lire(br#"{"a":"\u12"}"#).is_err());
    }
}
