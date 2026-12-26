//! Le texte de ce qu'un programme écrit, au fur et à mesure : ses accents, sans les couleurs ni les gestes d'un terminal,
//! une ligne par ligne. Une barre qui se réécrit sur place (`\r`) y fait une ligne par état.

use axolithe_machine::console;

use crate::commande::sortie;
use crate::octets;

/// Une suite d'échappement qui ne finit pas n'avale pas plus que cela.
const ECHAPPEMENT_MAX: usize = 4096;

/// Où en est la lecture d'une suite d'échappement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Lecture {
    Texte,
    /// Après `ESC`.
    Echappe,
    /// `ESC [ … lettre` : une couleur, un déplacement.
    Commande,
    /// `ESC ] … BEL` ou `ESC \` : un titre, un lien.
    Chaine,
    /// Dans une chaîne, après `ESC`.
    FinDeChaine,
}

pub(super) struct Epure {
    /// La page de code de la console (`sortie::texte`).
    page: u32,
    /// Le début d'un caractère, coupé là.
    reste: Vec<u8>,
    lecture: Lecture,
    avale: usize,
    /// Un retour chariot attend de savoir ce qui le suit.
    retour: bool,
}

impl Epure {
    pub(super) fn new(page: u32) -> Self {
        Self {
            page,
            reste: Vec::new(),
            lecture: Lecture::Texte,
            avale: 0,
            retour: false,
        }
    }

    /// Le texte de `octets`, la suite de ce qui a déjà été lu ; `fin` : plus rien ne viendra.
    pub(super) fn lire(&mut self, octets: &[u8], fin: bool) -> String {
        self.reste.extend_from_slice(octets);
        let entiers = if fin {
            self.reste.len()
        } else {
            sortie::entiers(&self.reste)
        };
        let lus: Vec<u8> = self.reste.drain(..entiers).collect();
        let mut texte = String::with_capacity(lus.len());
        for c in decoder(&lus, self.page).chars() {
            self.signe(c, &mut texte);
        }
        if fin && std::mem::take(&mut self.retour) {
            texte.push('\n');
        }
        texte
    }

    /// Une partie de la sortie manque ici : ce qui suit n'est la suite de rien.
    pub(super) fn oublier(&mut self) {
        *self = Self::new(self.page);
    }

    fn signe(&mut self, c: char, texte: &mut String) {
        if self.lecture != Lecture::Texte {
            self.avale += 1;
            if self.avale > ECHAPPEMENT_MAX {
                self.lecture = Lecture::Texte;
            }
        }
        match self.lecture {
            Lecture::Texte => self.ecrire(c, texte),
            Lecture::Echappe => {
                self.lecture = match c {
                    '[' => Lecture::Commande,
                    ']' | 'P' | 'X' | '^' | '_' => Lecture::Chaine,
                    // Un choix de caractères (`ESC ( B`) : son dernier signe suit.
                    ' '..='/' => Lecture::Echappe,
                    _ => Lecture::Texte,
                }
            }
            Lecture::Commande => {
                if ('@'..='~').contains(&c) {
                    self.lecture = Lecture::Texte;
                }
            }
            Lecture::Chaine => match c {
                '\u{7}' => self.lecture = Lecture::Texte,
                '\u{1b}' => self.lecture = Lecture::FinDeChaine,
                _ => {}
            },
            Lecture::FinDeChaine => {
                self.lecture = if c == '\\' { Lecture::Texte } else { Lecture::Chaine };
            }
        }
    }

    fn ecrire(&mut self, c: char, texte: &mut String) {
        match c {
            '\u{1b}' => {
                self.lecture = Lecture::Echappe;
                self.avale = 0;
            }
            '\r' => self.retour = true,
            '\n' => {
                self.retour = false;
                texte.push('\n');
            }
            // Un caractère nul ferait passer le fichier pour un binaire ; la marque d'ordre des octets n'est pas du texte.
            '\u{feff}' => {}
            c if c.is_control() && c != '\t' => {}
            c => {
                if std::mem::take(&mut self.retour) {
                    texte.push('\n');
                }
                texte.push(c);
            }
        }
    }
}

/// De l'UTF-8 ; le reste dans la page de la console, ou en Windows-1252 quand ses octets sont ceux de ses lettres
/// accentuées, ou que la console est elle-même en UTF-8 : un programme qui n'écrit pas dans une console (Python, par
/// exemple) prend l'une ou l'autre.
fn decoder(octets: &[u8], page: u32) -> String {
    let (mut lettres, mut autres) = (0usize, 0usize);
    for octet in octets.utf8_chunks().flat_map(|morceau| morceau.invalid()) {
        // Les lettres accentuées sont de C0 à FF en Windows-1252, de 80 à A5 dans les pages des consoles.
        if *octet >= 0xC0 { lettres += 1 } else { autres += 1 }
    }
    if page == console::UTF_8 || lettres > autres {
        octets::texte(octets)
    } else {
        sortie::texte(octets, page)
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_machine::console::UTF_8;

    #[test]
    fn les_couleurs_partent_et_chaque_etat_d_une_barre_fait_une_ligne() {
        let ecrit = "\u{1b}[32m➜\u{1b}[39m  Local: http://localhost:\u{1b}[1m5173\u{1b}[22m/\r\n\u{1b}]0;titre\u{7}un\
                     \u{1b}]8;;http://a.test\u{1b}\\lien\u{1b}]8;;\u{1b}\\\n10 %\r\u{1b}[2K50 %\r100 %\r\n\u{1b}(Bfin\0\u{8}\tà\r"
            .as_bytes();
        let attendu = "➜  Local: http://localhost:5173/\nunlien\n10 %\n50 %\n100 %\nfin\tà\n";
        // Coupé partout : les mêmes mots.
        for coupe in 0..=ecrit.len() {
            let mut epure = Epure::new(UTF_8);
            let lu = epure.lire(&ecrit[..coupe], false) + &epure.lire(&ecrit[coupe..], true);
            assert_eq!(lu, attendu, "coupé à {coupe}");
        }
    }

    #[test]
    fn une_suite_qui_ne_finit_pas_ne_retient_pas_tout() {
        let mut epure = Epure::new(UTF_8);
        let lu = epure.lire(format!("a\u{1b}]{}suite", "x".repeat(ECHAPPEMENT_MAX)).as_bytes(), true);
        assert!(lu.starts_with('a') && lu.ends_with("suite"), "{}", lu.len());
    }

    #[cfg(windows)]
    #[test]
    fn les_accents_d_un_vieux_programme_se_lisent_dans_l_une_ou_l_autre_page() {
        // Windows-1252, puis la page 850 d'une console française, puis de l'UTF-8.
        for ecrit in [
            &b"Termin\xe9 : \xe0 l'\xe9t\xe9"[..],
            b"Termin\x82 : \x85 l'\x82t\x82",
            "Terminé : à l'été".as_bytes(),
        ] {
            assert_eq!(Epure::new(850).lire(ecrit, true), "Terminé : à l'été");
        }
    }
}
