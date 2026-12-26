//! Les montants et les nombres comme l'ancien serveur les comptait et les écrivait : les mêmes doubles, dans le même
//! ordre d'opérations (un prix calculé ici est, au bit près, celui de JavaScript), et les mêmes écritures
//! (`toFixed`, `String(nombre)`), refaites à l'identique. `format!("{:.2}")` de Rust arrondit une moitié exacte vers
//! le chiffre pair, `toFixed` vers le haut : 0,125 s'écrit « 0,13 » ici comme avant.

use serde_json::Value;

/// `value.toFixed(chiffres)` de JavaScript.
pub fn to_fixed(valeur: f64, chiffres: usize) -> String {
    if !valeur.is_finite() {
        return if valeur.is_nan() {
            "NaN".into()
        } else if valeur > 0.0 {
            "Infinity".into()
        } else {
            "-Infinity".into()
        };
    }
    if valeur.abs() >= 1e21 {
        return texte_js(valeur);
    }
    let negatif = valeur < 0.0;
    // L'écriture décimale exacte du double, assez longue pour voir une moitié exacte (aucun montant d'Axolithe n'a
    // de chiffres significatifs au-delà).
    let exacte = format!("{:.*}", chiffres + 60, valeur.abs());
    let (entiere, fraction) = exacte.split_once('.').unwrap_or((exacte.as_str(), ""));
    let mut chiffres_gardes: Vec<u8> = entiere.bytes().chain(fraction.bytes().take(chiffres)).collect();
    let reste = &fraction.as_bytes()[chiffres.min(fraction.len())..];
    // `toFixed` : de deux entiers aussi proches, le plus grand (une moitié exacte monte).
    if reste.first().is_some_and(|premier| *premier >= b'5') {
        let mut rang = chiffres_gardes.len();
        loop {
            if rang == 0 {
                chiffres_gardes.insert(0, b'1');
                break;
            }
            rang -= 1;
            if chiffres_gardes[rang] == b'9' {
                chiffres_gardes[rang] = b'0';
            } else {
                chiffres_gardes[rang] += 1;
                break;
            }
        }
    }
    let texte = String::from_utf8(chiffres_gardes).unwrap_or_default();
    let coupure = texte.len() - chiffres;
    let mut sortie = String::new();
    // (« -0.00 » : JavaScript garde le signe d'un négatif arrondi à zéro.)
    if negatif {
        sortie.push('-');
    }
    sortie.push_str(&texte[..coupure]);
    if chiffres > 0 {
        sortie.push('.');
        sortie.push_str(&texte[coupure..]);
    }
    sortie
}

/// `String(nombre)` de JavaScript (le plus court qui se relit, une puissance au-delà de 1e21 ou sous 1e-6).
pub fn texte_js(valeur: f64) -> String {
    if valeur.is_nan() {
        return "NaN".into();
    }
    if valeur.is_infinite() {
        return if valeur > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if valeur == 0.0 {
        return "0".into();
    }
    let absolu = valeur.abs();
    if (1e-6..1e21).contains(&absolu) {
        // Rust écrit le plus court qui se relit, sans puissance ; « 5 » et non « 5.0 ».
        return format!("{valeur}");
    }
    // `1e-7`, `3.5e-7`, `1e+21` : la forme de JavaScript.
    let scientifique = format!("{valeur:e}");
    let (mantisse, puissance) = scientifique.split_once('e').unwrap_or((scientifique.as_str(), "0"));
    let puissance: i32 = puissance.parse().unwrap_or(0);
    if puissance >= 0 {
        format!("{mantisse}e+{puissance}")
    } else {
        format!("{mantisse}e{puissance}")
    }
}

/// Un montant comme la page le montre : « 0,00 $ », trois chiffres sous un centime (`dollars`).
pub fn dollars(valeur: f64) -> String {
    let lu = if valeur.is_finite() { valeur } else { 0.0 };
    let chiffres = if valeur > 0.0 && valeur < 0.01 { 3 } else { 2 };
    format!("{} $", to_fixed(lu, chiffres).replace('.', ","))
}

/// Un nombre lu dans un catalogue, souvent écrit en texte (« 0.0000035 ») : `number` de lib/cloud/http.mjs.
pub fn nombre_lu(valeur: Option<&Value>) -> Option<f64> {
    let lu = match valeur? {
        Value::Number(nombre) => nombre.as_f64()?,
        Value::String(texte) => nombre_de_texte(texte)?,
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => return None,
    };
    lu.is_finite().then_some(lu)
}

/// `Number(texte)` de JavaScript, pour ce que les catalogues écrivent (décimal, puissance de dix ; vide : 0).
fn nombre_de_texte(texte: &str) -> Option<f64> {
    let net = texte.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if net.is_empty() {
        return Some(0.0);
    }
    let sans_signe = net.trim_start_matches(['+', '-']);
    // Rust lit aussi « inf », « nan » : JavaScript non (et « Infinity » n'est pas fini de toute façon).
    if sans_signe
        .bytes()
        .any(|octet| octet.is_ascii_alphabetic() && octet != b'e' && octet != b'E')
    {
        return None;
    }
    net.parse::<f64>().ok()
}

/// `Math.round(valeur * 10) / 10` écrit avec une virgule (« 5 », « 4,5 ») : `shown`.
pub fn au_dixieme(valeur: f64) -> String {
    texte_js(axolithe_store::js::arrondi(valeur * 10.0) / 10.0).replace('.', ",")
}

/// `Math.round(valeur * 1e6) / 1e6` (les prix du Studio).
pub fn au_millionieme(valeur: f64) -> f64 {
    axolithe_store::js::arrondi(valeur * 1e6) / 1e6
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn to_fixed_monte_une_moitie_exacte_comme_javascript() {
        // (Les valeurs de droite : Node 22, `x.toFixed(n)`.)
        for (valeur, chiffres, attendu) in [
            (0.125, 2, "0.13"),
            (0.375, 2, "0.38"),
            (2.5, 0, "3"),
            (0.5, 0, "1"),
            (1.005, 2, "1.00"),
            (0.378, 2, "0.38"),
            (0.0084, 3, "0.008"),
            (0.0085, 3, "0.009"),
            (9.995, 2, "9.99"),
            (9.63, 2, "9.63"),
            (0.0, 2, "0.00"),
            (999.995, 2, "1000.00"),
            (0.04084, 3, "0.041"),
            (-0.125, 2, "-0.13"),
            (-0.001, 2, "-0.00"),
            (12.0, 2, "12.00"),
        ] {
            assert_eq!(to_fixed(valeur, chiffres), attendu, "{valeur}.toFixed({chiffres})");
        }
    }

    #[test]
    fn les_montants_s_ecrivent_comme_la_page_les_montre() {
        assert_eq!(dollars(0.0), "0,00 $");
        assert_eq!(dollars(f64::NAN), "0,00 $");
        assert_eq!(dollars(0.37), "0,37 $");
        assert_eq!(dollars(0.378), "0,38 $");
        assert_eq!(dollars(0.008), "0,008 $");
        assert_eq!(dollars(10.0), "10,00 $");
        assert_eq!(dollars(9.8), "9,80 $");
        assert_eq!(dollars(0.035), "0,04 $");
    }

    #[test]
    fn string_de_javascript() {
        assert_eq!(texte_js(5.0), "5");
        assert_eq!(texte_js(0.05), "0.05");
        assert_eq!(texte_js(0.0000035), "0.0000035");
        assert_eq!(texte_js(3.5e-7), "3.5e-7");
        assert_eq!(texte_js(1e21), "1e+21");
        assert_eq!(texte_js(0.1 + 0.2), "0.30000000000000004");
        assert_eq!(texte_js(0.08168), "0.08168");
        assert_eq!(au_dixieme(4.5), "4,5");
        assert_eq!(au_dixieme(20.0), "20");
    }

    #[test]
    fn les_nombres_des_catalogues() {
        assert_eq!(nombre_lu(Some(&json!("0.0000035"))), Some(0.0000035));
        assert_eq!(nombre_lu(Some(&json!(0.05))), Some(0.05));
        assert_eq!(nombre_lu(Some(&json!(""))), Some(0.0));
        assert_eq!(nombre_lu(Some(&json!("-1"))), Some(-1.0));
        assert_eq!(nombre_lu(Some(&json!("inf"))), None);
        assert_eq!(nombre_lu(Some(&json!("abc"))), None);
        assert_eq!(nombre_lu(Some(&json!(true))), None);
        assert_eq!(nombre_lu(Some(&Value::Null)), None);
        assert_eq!(nombre_lu(None), None);
    }
}
