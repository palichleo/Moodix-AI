//! Le JSON tel que JavaScript le lit et l'écrit. Un nombre n'y a qu'une sorte : `1.0` et `1` sont le même nombre,
//! écrit `1` ; serde_json les tient pour deux (un flottant, un entier), et les écrirait `1.0` et `1`. Ce qui passe
//! d'un fichier ou d'une demande au moteur Python, ou dans une empreinte, est donc lu par `normaliser` et écrit par
//! `ecrire` : le moteur reçoit exactement ce que l'ancien serveur lui envoyait (un entier y reste un entier, un
//! nombre écrit `1.0` dans un fichier lui arrive `1`, comme avant).
//!
//! Le JSON écrit par JavaScript, lu par Rust. `JSON.stringify` écrit un demi-caractère seul (la moitié d'un émoji
//! coupé par `slice`) sous la forme `\ud83c`, et `JSON.parse` le relit ; `serde_json` le refuse, et avec lui tout le
//! texte. Ici, un tel demi-caractère devient « � » (U+FFFD), comme partout où Rust ne peut pas le garder ; le reste
//! est lu tel quel.

use std::borrow::Cow;

use serde_json::{Map, Number, Value};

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

/// Le plus grand entier que JavaScript tient exactement (`Number.MAX_SAFE_INTEGER`).
pub const ENTIER_SUR: f64 = 9_007_199_254_740_991.0;

/// Un nombre comme JavaScript le tient : un entier exact s'il en est un, sinon un flottant.
pub fn nombre(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() <= ENTIER_SUR {
        // Entier exact sous 2^53 : la conversion ne perd rien.
        Value::from(valeur as i64)
    } else {
        Number::from_f64(valeur).map_or(Value::Null, Value::Number)
    }
}

/// La valeur où chaque nombre est tenu comme JavaScript le tient (`nombre`).
pub fn normaliser(valeur: Value) -> Value {
    match valeur {
        Value::Number(n) if n.is_f64() => n.as_f64().map_or(Value::Number(n), nombre),
        Value::Array(liste) => Value::Array(liste.into_iter().map(normaliser).collect()),
        Value::Object(objet) => Value::Object(objet.into_iter().map(|(cle, v)| (cle, normaliser(v))).collect()),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => autre,
    }
}

/// `String(nombre)` de JavaScript : `0.1`, `1e+21`, `1e-7`, `-0` écrit `0`.
pub fn nombre_js(valeur: f64) -> String {
    if !valeur.is_finite() {
        return "null".into();
    }
    if valeur == 0.0 {
        return "0".into();
    }
    let signe = if valeur < 0.0 { "-" } else { "" };
    // Les chiffres les plus courts qui relisent le même nombre, et leur puissance de dix.
    let scientifique = format!("{:e}", valeur.abs());
    let (mantisse, puissance) = scientifique.split_once('e').unwrap_or((&scientifique, "0"));
    let chiffres: String = mantisse.chars().filter(char::is_ascii_digit).collect();
    let k = chiffres.len() as i64;
    let n = puissance.parse::<i64>().unwrap_or(0) + 1;
    let corps = if k <= n && n <= 21 {
        format!("{chiffres}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &chiffres[..n as usize], &chiffres[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{chiffres}", "0".repeat((-n) as usize))
    } else {
        let exposant = n - 1;
        let exposant = if exposant >= 0 {
            format!("+{exposant}")
        } else {
            exposant.to_string()
        };
        if k == 1 {
            format!("{chiffres}e{exposant}")
        } else {
            format!("{}.{}e{exposant}", &chiffres[..1], &chiffres[1..])
        }
    };
    format!("{signe}{corps}")
}

/// Un nombre tel que JavaScript l'écrit après l'avoir lu : un entier au-delà de 2^53 est un flottant pour lui
/// (`JSON.parse("12345678901234567890")` s'écrit `12345678901234567000`).
fn ecrire_nombre(n: &Number, sortie: &mut String) {
    let exact = n
        .as_i64()
        .map(i64::unsigned_abs)
        .or_else(|| n.as_u64())
        .is_some_and(|abs| abs <= 1 << 53);
    match n.as_f64() {
        Some(_) if !n.is_f64() && exact => sortie.push_str(&n.to_string()),
        Some(flottant) => sortie.push_str(&nombre_js(flottant)),
        None => sortie.push_str(&n.to_string()),
    }
}

/// Les clés d'un objet dans l'ordre où JavaScript les parcourt : les indices de tableau d'abord (« 0 », « 12 »,
/// sans zéro devant, sous 2^32 - 1), croissants, puis les autres dans l'ordre où elles sont entrées.
pub fn cles_dans_l_ordre(objet: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let indice = |cle: &str| -> Option<u32> {
        let chiffres = !cle.is_empty() && cle.len() <= 10 && cle.bytes().all(|octet| octet.is_ascii_digit());
        if !chiffres || (cle.len() > 1 && cle.starts_with('0')) {
            return None;
        }
        let valeur: u64 = cle.parse().ok()?;
        u32::try_from(valeur).ok().filter(|v| *v < u32::MAX)
    };
    let mut indices: Vec<(u32, (&String, &Value))> = Vec::new();
    let mut autres = Vec::new();
    for paire in objet {
        match indice(paire.0) {
            Some(rang) => indices.push((rang, paire)),
            None => autres.push(paire),
        }
    }
    indices.sort_by_key(|(rang, _)| *rang);
    indices.into_iter().map(|(_, paire)| paire).chain(autres).collect()
}

fn ecrire_texte(texte: &str, sortie: &mut String) {
    // serde_json échappe comme JSON.stringify : `\"`, `\\`, `\n`… et `\u00xx` en minuscules, rien d'autre.
    sortie.push_str(&Value::String(texte.to_owned()).to_string());
}

fn ecrire_dans(valeur: &Value, retrait: Option<usize>, profondeur: usize, sortie: &mut String) {
    let ligne = |sortie: &mut String, profondeur: usize| {
        if let Some(retrait) = retrait {
            sortie.push('\n');
            sortie.push_str(&" ".repeat(retrait * profondeur));
        }
    };
    match valeur {
        Value::Null => sortie.push_str("null"),
        Value::Bool(oui) => sortie.push_str(if *oui { "true" } else { "false" }),
        Value::Number(n) => ecrire_nombre(n, sortie),
        Value::String(texte) => ecrire_texte(texte, sortie),
        Value::Array(liste) => {
            sortie.push('[');
            for (rang, element) in liste.iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                ligne(sortie, profondeur + 1);
                ecrire_dans(element, retrait, profondeur + 1, sortie);
            }
            if !liste.is_empty() {
                ligne(sortie, profondeur);
            }
            sortie.push(']');
        }
        Value::Object(objet) => {
            sortie.push('{');
            for (rang, (cle, element)) in cles_dans_l_ordre(objet).into_iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                ligne(sortie, profondeur + 1);
                ecrire_texte(cle, sortie);
                sortie.push(':');
                if retrait.is_some() {
                    sortie.push(' ');
                }
                ecrire_dans(element, retrait, profondeur + 1, sortie);
            }
            if !objet.is_empty() {
                ligne(sortie, profondeur);
            }
            sortie.push('}');
        }
    }
}

/// `JSON.stringify(valeur)`.
pub fn ecrire(valeur: &Value) -> String {
    let mut sortie = String::new();
    ecrire_dans(valeur, None, 0, &mut sortie);
    sortie
}

/// `JSON.stringify(valeur, null, 2)` : ce que l'ancien serveur écrivait dans ses fichiers.
pub fn ecrire_joli(valeur: &Value) -> String {
    let mut sortie = String::new();
    ecrire_dans(valeur, Some(2), 0, &mut sortie);
    sortie
}

/// Les clés triées comme `Array.prototype.sort` les trie : par unités UTF-16.
fn ordre_js(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// La forme canonique d'une valeur (`canonical` de lib/native-workflows.mjs) : les clés de chaque objet triées,
/// sans espaces, les nombres écrits comme JavaScript. Ce dont on prend l'empreinte.
pub fn canonique(valeur: &Value) -> String {
    let mut sortie = String::new();
    canonique_dans(valeur, &mut sortie);
    sortie
}

fn canonique_dans(valeur: &Value, sortie: &mut String) {
    match valeur {
        Value::Array(liste) => {
            sortie.push('[');
            for (rang, element) in liste.iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                canonique_dans(element, sortie);
            }
            sortie.push(']');
        }
        Value::Object(objet) => {
            let mut cles: Vec<&String> = objet.keys().collect();
            cles.sort_by(|a, b| ordre_js(a, b));
            sortie.push('{');
            for (rang, cle) in cles.into_iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                ecrire_texte(cle, sortie);
                sortie.push(':');
                if let Some(element) = objet.get(cle) {
                    canonique_dans(element, sortie);
                }
            }
            sortie.push('}');
        }
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => {
            ecrire_dans(autre, None, 0, sortie)
        }
    }
}

/// Un objet vide.
pub fn objet() -> Value {
    Value::Object(Map::new())
}

/// La longueur d'un texte comme JavaScript la compte (`text.length`, en unités UTF-16).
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

/// Un nombre JSON fini (`typeof value === 'number' && Number.isFinite(value)`).
pub fn fini(valeur: Option<&Value>) -> Option<f64> {
    valeur.and_then(Value::as_f64).filter(|nombre| nombre.is_finite())
}

/// Un entier JSON (`Number.isInteger`), y compris écrit `5.0`, tant qu'il est exact (sous 2^53).
pub fn entier(valeur: Option<&Value>) -> Option<i64> {
    let nombre = fini(valeur)?;
    (nombre.fract() == 0.0 && nombre.abs() < 9_007_199_254_740_992.0).then_some(nombre as i64)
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

#[cfg(test)]
mod essais_nombres {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_nombres_s_ecrivent_comme_javascript_les_ecrit() {
        for (valeur, attendu) in [
            (0.1, "0.1"),
            (1.0, "1"),
            (-0.0, "0"),
            (0.5, "0.5"),
            (-2.75, "-2.75"),
            (1e21, "1e+21"),
            (1.5e21, "1.5e+21"),
            (1e20, "100000000000000000000"),
            (123456789.125, "123456789.125"),
            (0.000001, "0.000001"),
            (1e-7, "1e-7"),
            (1.25e-7, "1.25e-7"),
            (0.1 + 0.2, "0.30000000000000004"),
            (5e-324, "5e-324"),
        ] {
            assert_eq!(nombre_js(valeur), attendu, "{valeur}");
        }
    }

    #[test]
    fn un_nombre_ecrit_un_point_zero_redevient_un_entier() {
        let lu: Value = serde_json::from_str(r#"{"a":1.0,"b":[2.50,3e2],"c":0.75}"#).unwrap();
        assert_ne!(lu["a"], json!(1));
        let normalise = normaliser(lu);
        assert_eq!(normalise["a"], json!(1));
        assert_eq!(normalise["b"], json!([2.5, 300]));
        assert_eq!(ecrire(&normalise), r#"{"a":1,"b":[2.5,300],"c":0.75}"#);
    }

    #[test]
    fn l_ecriture_jolie_et_la_forme_canonique_sont_celles_de_l_ancien_serveur() {
        let valeur = json!({ "z": [], "a": { "y": "été\n\"", "b": [1, {}] }, "é": true });
        assert_eq!(
            ecrire_joli(&valeur),
            "{\n  \"z\": [],\n  \"a\": {\n    \"y\": \"été\\n\\\"\",\n    \"b\": [\n      1,\n      {}\n    ]\n  },\n  \"é\": true\n}"
        );
        assert_eq!(
            canonique(&valeur),
            r#"{"a":{"b":[1,{}],"y":"été\n\""},"z":[],"é":true}"#
        );
        assert_eq!(ecrire(&json!("\u{1f}")), "\"\\u001f\"");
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

#[cfg(test)]
mod essais_ordre {
    use super::*;

    #[test]
    fn les_indices_viennent_d_abord_et_un_grand_entier_s_ecrit_arrondi() {
        let valeur = lire(r#"{"b":1,"10":2,"2":3,"02":4,"4294967295":5,"a":"\u0001\"é\n😀"}"#.as_bytes()).unwrap();
        assert_eq!(
            ecrire(&valeur),
            "{\"2\":3,\"10\":2,\"b\":1,\"02\":4,\"4294967295\":5,\"a\":\"\\u0001\\\"é\\n😀\"}"
        );
        assert_eq!(
            ecrire(&lire(b"[5.0, 1e2, -0, 12345678901234567890, 9007199254740993, -9007199254740992]").unwrap()),
            "[5,100,0,12345678901234567000,9007199254740992,-9007199254740992]"
        );
        for (x, attendu) in [
            (1e21, "1e+21"),
            (1e-7, "1e-7"),
            (123456789012345680000.0, "123456789012345680000"),
            (5e-324, "5e-324"),
        ] {
            assert_eq!(nombre_js(x), attendu);
        }
    }
}
