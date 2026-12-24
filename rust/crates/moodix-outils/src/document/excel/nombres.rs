//! Un nombre d'Excel tel qu'on le lit : une date écrite en clair et non son nombre de jours, un pourcentage, une monnaie.
//! La précision n'est jamais réduite à celle de l'écran : un calcul sur ces valeurs reste juste.

use jiff::ToSpan as _;
use jiff::civil::date;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Format {
    General,
    Pourcent,
    /// Son signe, écrit après le nombre.
    Devise(String),
    Date,
    DateEtHeure,
    Heure,
    /// Un temps écoulé, qui peut dépasser vingt-quatre heures (`[h]:mm`).
    Duree,
}

/// Un code de format sans ce qui n'est pas une instruction : textes entre guillemets, caractères échappés, couleurs.
/// Rend aussi le signe de monnaie trouvé en route.
fn instructions(code: &str) -> (String, Option<String>) {
    let (mut garde, mut devise) = (String::new(), None);
    // Les autres sections sont pour les nombres négatifs, nuls, et les textes.
    let mut lettres = code.chars();
    while let Some(lettre) = lettres.next() {
        match lettre {
            ';' => break,
            '"' => {
                let texte: String = lettres.by_ref().take_while(|c| *c != '"').collect();
                if ["€", "$", "£", "¥"].contains(&texte.trim()) {
                    devise = Some(texte.trim().to_owned());
                }
            }
            '\\' | '_' | '*' => {
                lettres.next();
            }
            '[' => {
                let entre: String = lettres.by_ref().take_while(|c| *c != ']').collect();
                if let Some(monnaie) = entre.strip_prefix('$') {
                    let signe = monnaie.split('-').next().unwrap_or_default().trim();
                    if !signe.is_empty() {
                        devise = Some(signe.to_owned());
                    }
                } else if !entre.is_empty() && entre.chars().all(|c| "hmsHMS".contains(c)) {
                    garde.push('[');
                }
            }
            '€' | '$' | '£' | '¥' => devise = Some(lettre.to_string()),
            _ => garde.push(lettre.to_ascii_lowercase()),
        }
    }
    (garde, devise)
}

impl Format {
    /// Un format d'Excel qui n'a que son numéro.
    pub(super) fn connu(id: u32) -> Self {
        match id {
            9 | 10 => Format::Pourcent,
            14..=17 | 27..=31 | 34..=36 | 50..=54 | 57 | 58 => Format::Date,
            18..=21 | 32 | 33 | 45 | 47 | 55 | 56 => Format::Heure,
            22 => Format::DateEtHeure,
            46 => Format::Duree,
            _ => Format::General,
        }
    }

    pub(super) fn du_code(code: &str) -> Self {
        let (code, devise) = instructions(code);
        if code == "general" {
            return Format::General;
        }
        let heure = code.contains(['h', 's']);
        if code.contains('[') {
            Format::Duree
        } else if code.contains(['y', 'd']) || (code.contains('m') && !heure) {
            if heure { Format::DateEtHeure } else { Format::Date }
        } else if heure {
            Format::Heure
        } else if code.contains('%') {
            Format::Pourcent
        } else {
            devise.map_or(Format::General, Format::Devise)
        }
    }

    /// Le nombre `brut` du fichier, tel qu'on le lit ; ce qui n'est pas un nombre est rendu tel quel.
    pub(super) fn montrer(&self, brut: &str, depuis_1904: bool) -> String {
        let Some(nombre) = brut.parse::<f64>().ok().filter(|nombre| nombre.is_finite()) else {
            return brut.to_owned();
        };
        let date = |avec_heure| dater(nombre, depuis_1904, avec_heure).unwrap_or_else(|| arrondi(nombre));
        match self {
            Format::General => arrondi(nombre),
            Format::Pourcent => format!("{}%", arrondi(nombre * 100.0)),
            Format::Devise(signe) => format!("{} {signe}", arrondi(nombre)),
            Format::Date => date(false),
            Format::DateEtHeure => date(true),
            Format::Heure if (0.0..1.0).contains(&nombre) => horaire((nombre * 86_400.0).round() as u64),
            Format::Heure => date(true),
            Format::Duree if (0.0..1e7).contains(&nombre) => horaire((nombre * 86_400.0).round() as u64),
            Format::Duree => arrondi(nombre),
        }
    }
}

/// Quinze chiffres, comme Excel : `0.1 + 0.2` y vaut `0.3`.
pub(in crate::document) fn arrondi(nombre: f64) -> String {
    let quinze = format!("{nombre:.14e}").parse().unwrap_or(nombre);
    if quinze != 0.0 && !(1e-9..1e21).contains(&f64::abs(quinze)) {
        format!("{quinze:e}")
    } else {
        // `-0` se lit `0`.
        (quinze + 0.0).to_string()
    }
}

fn horaire(secondes: u64) -> String {
    let (heures, minutes, reste) = (secondes / 3600, secondes / 60 % 60, secondes % 60);
    if reste == 0 {
        format!("{heures:02}:{minutes:02}")
    } else {
        format!("{heures:02}:{minutes:02}:{reste:02}")
    }
}

/// Le jour compté par Excel depuis 1900 (ou 1904) ; rien hors de ce qu'Excel sait dater.
fn dater(nombre: f64, depuis_1904: bool, avec_heure: bool) -> Option<String> {
    if !(0.0..2_958_466.0).contains(&nombre) {
        return None;
    }
    let secondes = if avec_heure {
        (nombre * 86_400.0).round() as i64
    } else {
        nombre.floor() as i64 * 86_400
    };
    let jours = secondes / 86_400;
    let origine = if depuis_1904 {
        date(1904, 1, 1)
    } else if jours < 60 {
        date(1899, 12, 31)
    } else {
        // Excel compte un 29 février 1900 qui n'a pas existé.
        date(1899, 12, 30)
    };
    let jour = origine.checked_add(jours.days()).ok()?;
    let heure = secondes % 86_400;
    Some(if avec_heure && heure > 0 {
        format!("{jour} {}", horaire(heure as u64))
    } else {
        jour.to_string()
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_code_de_format_dit_ce_que_le_nombre_est() {
        for (code, attendu) in [
            ("General", Format::General),
            ("#,##0.00", Format::General),
            ("0.0%", Format::Pourcent),
            ("dd/mm/yyyy", Format::Date),
            ("mmm\\-yy", Format::Date),
            ("[$-40C]d mmmm yyyy;@", Format::Date),
            ("yyyy\\-mm\\-dd\\ hh:mm:ss", Format::DateEtHeure),
            ("h:mm AM/PM", Format::Heure),
            ("mm:ss", Format::Heure),
            ("[h]:mm", Format::Duree),
            ("[Red]0.00", Format::General),
            ("0 \"jours\"", Format::General),
            ("#,##0.00\\ \"€\"", Format::Devise("€".into())),
            ("#,##0\\ [$€-40C]", Format::Devise("€".into())),
            ("[$CHF] 0", Format::Devise("CHF".into())),
            ("$#,##0;[Red]-$#,##0", Format::Devise("$".into())),
        ] {
            assert_eq!(Format::du_code(code), attendu, "{code}");
        }
    }

    #[test]
    fn un_nombre_se_lit_comme_dans_excel() {
        for (format, brut, attendu) in [
            (Format::General, "0.30000000000000004", "0.3"),
            (Format::General, "1234567.891", "1234567.891"),
            (Format::General, "-0", "0"),
            (Format::General, "1E+25", "1e25"),
            (Format::General, "n/a", "n/a"),
            (Format::Pourcent, "0.07", "7%"),
            (Format::Devise("€".into()), "12.5", "12.5 €"),
            (Format::Date, "46022", "2025-12-31"),
            (Format::Date, "1", "1900-01-01"),
            (Format::Date, "61", "1900-03-01"),
            (Format::Date, "46022.99", "2025-12-31"),
            (Format::Date, "-5", "-5"),
            (Format::Date, "99999999", "99999999"),
            (Format::DateEtHeure, "46022.5", "2025-12-31 12:00"),
            (Format::DateEtHeure, "46022.999999", "2026-01-01"),
            (Format::Heure, "0.75", "18:00"),
            (Format::Duree, "1.5", "36:00"),
        ] {
            assert_eq!(format.montrer(brut, false), attendu, "{format:?} {brut}");
        }
        assert_eq!(Format::Date.montrer("0", true), "1904-01-01");
    }
}
