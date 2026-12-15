//! Les expressions régulières de l'ancien code, écrites en JavaScript, relues ici avec le sens qu'elles avaient là.
//!
//! `fancy-regex` sait les regards en avant et en arrière ; ce qui diffère encore de JavaScript est traduit par
//! `traduire` : `\s` (JavaScript compte U+FEFF et pas U+0085), `\d` et `\w` (ASCII seulement en JavaScript,
//! Unicode en Rust), `.` (qui ne prend aucune fin de ligne de JavaScript). `\b` et `\S` dans une classe ne se
//! traduisent pas : écrits à la main là où l'ancien code s'en servait (un essai compile chaque motif).

use std::sync::OnceLock;

use fancy_regex::Regex;

/// Les espaces de JavaScript (`\s`), pour une classe.
pub const ESPACES: &str =
    r"\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
/// Les mêmes sans les fins de ligne `\r` et `\n` (`[^\S\r\n]`).
pub const ESPACES_SUR_LA_LIGNE: &str =
    r"\t\x0B\x0C \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// Un motif de JavaScript dans la syntaxe de `fancy-regex`, au même sens. `point_tout` : le drapeau `s`.
pub fn traduire(source: &str, point_tout: bool) -> String {
    let mut sortie = String::with_capacity(source.len() * 2);
    let mut classe = false;
    let mut caracteres = source.chars().peekable();
    while let Some(c) = caracteres.next() {
        match c {
            '\\' => {
                let Some(suivant) = caracteres.next() else {
                    sortie.push('\\');
                    break;
                };
                match (suivant, classe) {
                    ('s', false) => sortie.push_str(&format!("[{ESPACES}]")),
                    ('s', true) => sortie.push_str(ESPACES),
                    ('S', false) => sortie.push_str(&format!("[^{ESPACES}]")),
                    ('d', false) => sortie.push_str("[0-9]"),
                    ('d', true) => sortie.push_str("0-9"),
                    ('D', false) => sortie.push_str("[^0-9]"),
                    ('w', false) => sortie.push_str("[A-Za-z0-9_]"),
                    ('w', true) => sortie.push_str("A-Za-z0-9_"),
                    (autre, _) => {
                        sortie.push('\\');
                        sortie.push(autre);
                    }
                }
            }
            '[' if !classe => {
                classe = true;
                sortie.push('[');
                if caracteres.peek() == Some(&'^') {
                    caracteres.next();
                    sortie.push('^');
                }
                // Un `]` juste après l'ouverture est un caractère en Rust, une classe vide en JavaScript : jamais écrit.
            }
            ']' if classe => {
                classe = false;
                sortie.push(']');
            }
            '.' if !classe && !point_tout => sortie.push_str(r"[^\n\r\x{2028}\x{2029}]"),
            // En Rust, `[` dans une classe en ouvre une autre ; en JavaScript c'est un caractère.
            '[' => sortie.push_str(r"\["),
            '&' | '~' | '-' if classe && caracteres.peek() == Some(&c) => {
                sortie.push('\\');
                sortie.push(c);
            }
            autre => sortie.push(autre),
        }
    }
    sortie
}

// Des motifs écrits dans ce code, jamais venus de l'extérieur : l'essai `chaque_motif_se_compile` les compile tous.
#[allow(clippy::expect_used, reason = "motifs constants, compilés par un essai")]
pub fn compiler(cellule: &'static OnceLock<Regex>, source: &str, drapeaux: &str) -> &'static Regex {
    cellule.get_or_init(|| {
        let mut prefixe = String::new();
        if drapeaux.contains('i') {
            prefixe.push_str("(?i)");
        }
        Regex::new(&format!("{prefixe}{}", traduire(source, drapeaux.contains('s')))).expect("motif constant")
    })
}

/// Déclare un motif de JavaScript : `motif!(nom, r"source", "drapeaux")`.
#[macro_export]
macro_rules! motif {
    ($nom:ident, $source:expr, $drapeaux:literal) => {
        pub fn $nom() -> &'static fancy_regex::Regex {
            static CELLULE: std::sync::OnceLock<fancy_regex::Regex> = std::sync::OnceLock::new();
            $crate::motifs::compiler(&CELLULE, &$source, $drapeaux)
        }
    };
}

/// `motif.test(texte)` : une erreur de la recherche (trop de retours en arrière) vaut « pas trouvé ».
pub fn trouve(motif: &Regex, texte: &str) -> bool {
    motif.is_match(texte).unwrap_or(false)
}

/// `texte.replace(motif_global, remplacement)` pour un remplacement fixe.
pub fn remplacer_tout(motif: &Regex, texte: &str, remplacement: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    let mut fin = 0;
    for trouve in motif.find_iter(texte).flatten() {
        sortie.push_str(&texte[fin..trouve.start()]);
        sortie.push_str(remplacement);
        fin = trouve.end();
    }
    sortie.push_str(&texte[fin..]);
    sortie
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_traduction_garde_le_sens_de_javascript() {
        assert_eq!(traduire(r"a\d+\.", false), r"a[0-9]+\.");
        assert_eq!(
            traduire(r"[\s’]x.", false),
            format!(r"[{ESPACES}’]x[^\n\r\x{{2028}}\x{{2029}}]")
        );
        let motif = Regex::new(&traduire(r"^\s+$", false)).unwrap();
        assert!(motif.is_match("\u{FEFF}").unwrap());
        assert!(!motif.is_match("\u{85}").unwrap());
        let chiffres = Regex::new(&traduire(r"^\d$", false)).unwrap();
        assert!(!chiffres.is_match("٣").unwrap());
    }
}
