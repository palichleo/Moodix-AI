//! Le JSON écrit comme `JSON.stringify` l'écrit, au caractère près : c'est le texte envoyé au modèle de chat.
//!
//! Trois écarts avec `serde_json::to_string` : un nombre s'écrit comme JavaScript l'écrit (`5` et non `5.0`,
//! `1e+21` et non `1e21`, un entier au-delà de 2^53 tel que `JSON.parse` l'a lu) ; les clés qui sont des indices
//! (« 0 », « 12 ») viennent d'abord, dans l'ordre croissant, comme dans tout objet de JavaScript ; un nombre lu de
//! `5.0` est l'entier 5.

use serde_json::{Map, Number, Value};

/// `JSON.stringify(valeur)`.
pub fn ecrire(valeur: &Value) -> String {
    let mut sortie = String::new();
    ecrire_dans(valeur, &mut sortie);
    sortie
}

fn ecrire_dans(valeur: &Value, sortie: &mut String) {
    match valeur {
        Value::Null => sortie.push_str("null"),
        Value::Bool(oui) => sortie.push_str(if *oui { "true" } else { "false" }),
        Value::Number(nombre) => sortie.push_str(&nombre_json(nombre)),
        Value::String(texte) => chaine(texte, sortie),
        Value::Array(liste) => {
            sortie.push('[');
            for (rang, element) in liste.iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                ecrire_dans(element, sortie);
            }
            sortie.push(']');
        }
        Value::Object(objet) => {
            sortie.push('{');
            for (rang, (cle, element)) in cles_dans_l_ordre(objet).into_iter().enumerate() {
                if rang > 0 {
                    sortie.push(',');
                }
                chaine(cle, sortie);
                sortie.push(':');
                ecrire_dans(element, sortie);
            }
            sortie.push('}');
        }
    }
}

/// Les clés d'un objet dans l'ordre où JavaScript les parcourt : les indices d'abord, croissants, puis les autres
/// dans l'ordre où elles sont entrées.
pub fn cles_dans_l_ordre(objet: &Map<String, Value>) -> Vec<(&String, &Value)> {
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

/// Une clé qui est un indice de tableau pour JavaScript : un entier écrit sans zéro devant, sous 2^32 - 1.
fn indice(cle: &str) -> Option<u32> {
    if cle.is_empty() || cle.len() > 10 || !cle.bytes().all(|octet| octet.is_ascii_digit()) {
        return None;
    }
    if cle.len() > 1 && cle.starts_with('0') {
        return None;
    }
    let valeur: u64 = cle.parse().ok()?;
    (valeur < u64::from(u32::MAX)).then_some(valeur as u32)
}

fn chaine(texte: &str, sortie: &mut String) {
    sortie.push('"');
    for c in texte.chars() {
        match c {
            '"' => sortie.push_str("\\\""),
            '\\' => sortie.push_str("\\\\"),
            '\u{08}' => sortie.push_str("\\b"),
            '\u{0C}' => sortie.push_str("\\f"),
            '\n' => sortie.push_str("\\n"),
            '\r' => sortie.push_str("\\r"),
            '\t' => sortie.push_str("\\t"),
            c if (c as u32) < 0x20 => sortie.push_str(&format!("\\u{:04x}", c as u32)),
            c => sortie.push(c),
        }
    }
    sortie.push('"');
}

/// Un nombre de `serde_json` tel que JavaScript l'écrirait après l'avoir lu (`JSON.parse` lit tout nombre en
/// double précision).
pub fn nombre_json(nombre: &Number) -> String {
    if let Some(entier) = nombre.as_i64()
        && entier.unsigned_abs() <= 1 << 53
    {
        return entier.to_string();
    }
    if let Some(entier) = nombre.as_u64()
        && entier <= 1 << 53
    {
        return entier.to_string();
    }
    nombre.as_f64().map_or_else(|| "null".to_string(), nombre_js)
}

/// `String(x)` pour un nombre (Number::toString, ECMA-262 6.1.6.1.20) ; `null` pour ce que JSON n'écrit pas.
pub fn nombre_js(x: f64) -> String {
    if !x.is_finite() {
        return "null".to_string();
    }
    if x == 0.0 {
        return "0".to_string();
    }
    if x < 0.0 {
        return format!("-{}", nombre_js(-x));
    }
    // Les chiffres les plus courts qui redonnent x (Rust et JavaScript choisissent les mêmes), et l'exposant.
    let scientifique = format!("{x:e}");
    let (mantisse, exposant) = scientifique.split_once('e').unwrap_or((&scientifique, "0"));
    let chiffres: String = mantisse.chars().filter(char::is_ascii_digit).collect();
    let k = chiffres.len() as i64;
    let n = exposant.parse::<i64>().unwrap_or(0) + 1;
    if k <= n && n <= 21 {
        let mut texte = chiffres;
        texte.extend(std::iter::repeat_n('0', (n - k) as usize));
        texte
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &chiffres[..n as usize], &chiffres[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{}", "0".repeat((-n) as usize), chiffres)
    } else {
        let signe = if n - 1 < 0 { '-' } else { '+' };
        let puissance = (n - 1).abs();
        if k == 1 {
            format!("{chiffres}e{signe}{puissance}")
        } else {
            format!("{}.{}e{signe}{puissance}", &chiffres[..1], &chiffres[1..])
        }
    }
}

/// Un nombre à mettre dans une valeur : un entier exact s'écrit en entier (`Number.isInteger`).
pub fn nombre(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() <= 9_007_199_254_740_992.0 {
        Value::from(x as i64)
    } else {
        Number::from_f64(x).map_or(Value::Null, Value::Number)
    }
}

/// `JSON.parse(texte)` : une valeur, ou rien quand JavaScript lèverait une erreur.
pub fn lire(texte: &str) -> Option<Value> {
    serde_json::from_str(texte).ok()
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_nombres_s_ecrivent_comme_en_javascript() {
        for (x, attendu) in [
            (1.0, "1"),
            (0.1, "0.1"),
            (-0.0, "0"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123456789012345680000.0, "123456789012345680000"),
            (1e-7, "1e-7"),
            (0.000001, "0.000001"),
            (1.5e-7, "1.5e-7"),
            (2.5e25, "2.5e+25"),
            (14.38, "14.38"),
            (10.04, "10.04"),
            (1.0 / 3.0, "0.3333333333333333"),
            (5e-324, "5e-324"),
            (1.7976931348623157e308, "1.7976931348623157e+308"),
            (f64::NAN, "null"),
        ] {
            assert_eq!(nombre_js(x), attendu, "{x}");
        }
        assert_eq!(
            ecrire(&lire("[5.0, 1e2, -0, 12345678901234567890, 9007199254740993]").unwrap()),
            "[5,100,0,12345678901234567000,9007199254740992]"
        );
    }

    #[test]
    fn les_indices_viennent_d_abord_et_les_textes_s_echappent() {
        let valeur = lire(r#"{"b":1,"10":2,"2":3,"02":4,"a":"\u0001\"é\n😀"}"#).unwrap();
        assert_eq!(
            ecrire(&valeur),
            "{\"2\":3,\"10\":2,\"b\":1,\"02\":4,\"a\":\"\\u0001\\\"é\\n😀\"}"
        );
        assert_eq!(ecrire(&json!({"x": [true, null, 0.5]})), r#"{"x":[true,null,0.5]}"#);
        assert_eq!(ecrire(&nombre(3.0)), "3");
    }
}
