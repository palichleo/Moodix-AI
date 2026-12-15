//! Les textes comme JavaScript les mesurait et les coupait, pour que la demande soit la même au caractère près, et
//! les motifs de l'ancien code réécrits pour la bibliothèque `regex`.
//!
//! Ce qui diffère entre les expressions de JavaScript et celles de Rust, et comment chaque motif l'évite :
//! - `\s` de JavaScript compte U+FEFF et pas U+0085 ; celui de Rust l'inverse : `ESPACE` les nomme un par un.
//! - `\d` et `\w` de JavaScript sont ASCII, ceux de Rust Unicode : `[0-9]`, `[A-Za-z0-9_]`.
//! - `\b` de JavaScript (sans `u`) est ASCII : `(?-u:\b)`.
//! - `/i` sans `u` ne rapproche pas « ſ » de « s » ni le signe Kelvin de « k » ; `(?i)` de Rust le fait : un motif
//!   sans casse qui contient s ou k écrit ces lettres en classe (`[sS]`).
//! - `.` de JavaScript ne prend pas `\r`, U+2028, U+2029 ; aucun motif ici n'en dépend (`[\s\S]` partout).
//! - Les regards (`(?<=…)`, `(?!…)`) n'existent pas dans `regex` : écrits à la main là où ils servaient.

use std::sync::OnceLock;

use regex::Regex;

/// Les blancs de `\s` en JavaScript, à mettre dans une classe.
pub const BLANCS: &str =
    r"\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// `\s` de JavaScript.
pub fn s() -> String {
    format!("[{BLANCS}]")
}

/// `\S` de JavaScript.
pub fn non_s() -> String {
    format!("[^{BLANCS}]")
}

/// Un motif compilé une fois. Les motifs sont écrits ici, jamais venus de l'extérieur : l'essai
/// `chaque_motif_se_compile` de chaque module les compile tous.
#[allow(clippy::expect_used, reason = "motifs constants, compilés par les essais")]
pub fn compiler(cellule: &'static OnceLock<Regex>, source: impl FnOnce() -> String) -> &'static Regex {
    cellule.get_or_init(|| Regex::new(&source()).expect("motif constant"))
}

/// Déclare une fonction qui rend un motif compilé une fois ; `$source` est une expression qui rend son texte.
macro_rules! motif {
    ($(#[$doc:meta])* $nom:ident, $source:expr) => {
        $(#[$doc])*
        pub(crate) fn $nom() -> &'static regex::Regex {
            static CELLULE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
            $crate::passages::texte::compiler(&CELLULE, || String::from($source))
        }
    };
}
pub(crate) use motif;

/// Un blanc pour JavaScript (`\s`, ce que `trim()` retire).
pub fn blanc(c: char) -> bool {
    moodix_store::js::espace(c)
}

motif!(lettre_seule, r"^\p{L}$");

/// Une lettre pour `\p{L}` de JavaScript (`is_alphabetic` de Rust prend aussi des signes qui n'en sont pas).
pub fn lettre(c: char) -> bool {
    let mut tampon = [0; 4];
    lettre_seule().is_match(c.encode_utf8(&mut tampon))
}

/// `text.trim()`.
pub fn trim(texte: &str) -> &str {
    texte.trim_matches(blanc)
}

/// `text.length`.
pub fn longueur(texte: &str) -> usize {
    moodix_store::js::longueur(texte)
}

/// `text.slice(0, n)` en unités UTF-16. Une paire coupée en son milieu laisse sa première moitié seule en
/// JavaScript, que `JSON.stringify` écrivait `\ud83c` et que le modèle lisait comme un caractère inconnu : ici
/// « � », ce que `moodix_core::json::lire` en fait aussi.
pub fn couper(texte: &str, n: usize) -> String {
    let mut compte = 0;
    for (octet, caractere) in texte.char_indices() {
        let suivant = compte + caractere.len_utf16();
        if suivant > n {
            let mut coupe = texte[..octet].to_string();
            if compte < n {
                coupe.push('\u{FFFD}');
            }
            return coupe;
        }
        compte = suivant;
    }
    texte.to_string()
}

/// `text.slice(a, b)` en unités UTF-16, avec la même règle pour une paire coupée à chaque bout.
pub fn tranche(texte: &str, debut: usize, fin: usize) -> String {
    let mut sortie = String::new();
    let mut compte = 0;
    for caractere in texte.chars() {
        let largeur = caractere.len_utf16();
        let suivant = compte + largeur;
        if compte >= debut && suivant <= fin {
            sortie.push(caractere);
        } else if suivant > debut && compte < fin {
            sortie.push('\u{FFFD}');
        }
        compte = suivant;
        if compte >= fin {
            break;
        }
    }
    sortie
}

/// `text.replace(/\s+/g, ' ')`.
pub fn blancs_en_un(texte: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    let mut dans_blanc = false;
    for c in texte.chars() {
        if blanc(c) {
            if !dans_blanc {
                sortie.push(' ');
            }
            dans_blanc = true;
        } else {
            dans_blanc = false;
            sortie.push(c);
        }
    }
    sortie
}

/// `text.split(/\s+/)` : les morceaux entre les blancs, vides compris au début et à la fin.
pub fn mots_js(texte: &str) -> Vec<&str> {
    let mut morceaux = Vec::new();
    let mut debut = 0;
    let mut dans_blanc = false;
    for (octet, c) in texte.char_indices() {
        if blanc(c) {
            if !dans_blanc {
                morceaux.push(&texte[debut..octet]);
            }
            dans_blanc = true;
        } else if dans_blanc {
            dans_blanc = false;
            debut = octet;
        }
    }
    morceaux.push(if dans_blanc { "" } else { &texte[debut..] });
    morceaux
}

/// `String(valeur)` d'un nombre, comme JavaScript l'écrit (`5`, `5.2`, `0.1`).
pub fn nombre(valeur: f64) -> String {
    if valeur.is_nan() {
        return "NaN".into();
    }
    if valeur.is_infinite() {
        return if valeur > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if valeur == 0.0 {
        return "0".into();
    }
    moodix_store::js::nombre_dit(valeur)
}

/// Une clé que JavaScript range avant les autres dans un objet : un indice de tableau (`0`, `12`, pas `012`).
fn cle_indice(cle: &str) -> Option<u32> {
    let valeur: u32 = cle.parse().ok()?;
    (valeur != u32::MAX && valeur.to_string() == cle).then_some(valeur)
}

/// `JSON.stringify(valeur)` : les nombres comme JavaScript les écrit, les clés-indices d'abord, dans l'ordre.
pub fn json_js(valeur: &serde_json::Value) -> String {
    use serde_json::Value;
    match valeur {
        Value::Null => "null".into(),
        Value::Bool(oui) => oui.to_string(),
        Value::Number(n) => n.as_f64().map_or_else(|| n.to_string(), nombre),
        Value::String(texte) => serde_json::Value::String(texte.clone()).to_string(),
        Value::Array(liste) => format!("[{}]", liste.iter().map(json_js).collect::<Vec<_>>().join(",")),
        Value::Object(objet) => {
            let mut indices: Vec<(u32, &String)> = objet
                .keys()
                .filter_map(|cle| cle_indice(cle).map(|rang| (rang, cle)))
                .collect();
            indices.sort();
            let cles = indices
                .into_iter()
                .map(|(_, cle)| cle)
                .chain(objet.keys().filter(|cle| cle_indice(cle).is_none()));
            let morceaux: Vec<String> = cles
                .map(|cle| format!("{}:{}", Value::String(cle.clone()), json_js(&objet[cle.as_str()])))
                .collect();
            format!("{{{}}}", morceaux.join(","))
        }
    }
}

/// `Math.round(valeur * 10) / 10`.
pub fn au_dixieme(valeur: f64) -> f64 {
    moodix_store::js::arrondi(valeur * 10.0) / 10.0
}

/// `Number(texte)` d'un texte de chiffres (`5`, `5.2`) : ce que les motifs ont déjà vérifié.
pub fn nombre_lu(texte: &str) -> f64 {
    texte.parse().unwrap_or(f64::NAN)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn couper_compte_en_unites_utf16_et_marque_la_paire_coupee() {
        assert_eq!(couper("🎬abc", 1), "\u{FFFD}");
        assert_eq!(couper("🎬abc", 2), "🎬");
        assert_eq!(couper("🎬abc", 3), "🎬a");
        assert_eq!(couper("été", 10), "été");
        assert_eq!(tranche("a🎬b", 2, 4), "\u{FFFD}b");
        assert_eq!(tranche("abcdef", 1, 3), "bc");
    }

    #[test]
    fn les_blancs_sont_ceux_de_javascript() {
        assert_eq!(trim("\u{FEFF} a \u{A0}"), "a");
        // U+0085 n'est pas un blanc pour JavaScript.
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(blancs_en_un(" a \n\t b "), " a b ");
        assert_eq!(mots_js(" a  b "), ["", "a", "b", ""]);
        assert_eq!(mots_js("a"), ["a"]);
        assert_eq!(mots_js(""), [""]);
    }

    #[test]
    fn les_nombres_s_ecrivent_comme_string_de_javascript() {
        assert_eq!(nombre(5.0), "5");
        assert_eq!(nombre(5.2), "5.2");
        assert_eq!(nombre(-0.0), "0");
        assert_eq!(nombre(au_dixieme(0.15 + 0.1)), "0.3");
        assert_eq!(nombre(f64::INFINITY), "Infinity");
    }
}
