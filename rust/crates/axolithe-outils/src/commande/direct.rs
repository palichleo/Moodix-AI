//! Ce qu'une commande écrit, dit pendant qu'elle tourne : le texte ajouté depuis la fois d'avant, sans couper un
//! caractère ni une fin de ligne, et jamais plus que `EN_DIRECT_MAX` octets pour une commande. Le reste se lit à sa fin.

use std::time::Duration;

use super::sortie;
use crate::accord::Ecoute;
use crate::taille::coupure_avant;

/// Le temps entre deux envois.
pub const PAS: Duration = Duration::from_millis(200);
/// Ce qui est dit d'une commande pendant qu'elle tourne, au plus.
pub const EN_DIRECT_MAX: usize = 64 * 1024;

/// Où en est ce qui a été dit.
pub struct Direct {
    /// La page de code de la console (`sortie::texte`).
    page: u32,
    /// Les octets de la sortie déjà passés, et ceux du texte envoyé.
    lus: usize,
    envoyes: usize,
}

impl Direct {
    pub fn new(page: u32) -> Self {
        Self {
            page,
            lus: 0,
            envoyes: 0,
        }
    }

    /// Dit à `ecoute` ce que `ecrit`, toute la sortie jusqu'ici, a de nouveau. `fin` : plus rien ne viendra.
    pub fn dire(&mut self, ecrit: &[u8], fin: bool, ecoute: &dyn Ecoute) {
        if self.envoyes >= EN_DIRECT_MAX {
            return;
        }
        let Some(nouveau) = ecrit.get(self.lus..) else { return };
        // Bien plus que ce qui peut encore partir n'est pas même décodé.
        let entier = nouveau.len() <= EN_DIRECT_MAX;
        let nouveau = &nouveau[..nouveau.len().min(EN_DIRECT_MAX)];
        let garde = if fin && entier { nouveau.len() } else { entiers(nouveau) };
        self.lus += garde;
        let texte = sortie::texte(&nouveau[..garde], self.page).replace("\r\n", "\n");
        let place = coupure_avant(&texte, EN_DIRECT_MAX - self.envoyes);
        // Coupé là, plus rien ne suit : ce qui est dit reste un début, sans trou.
        self.envoyes = if entier && place == texte.len() {
            self.envoyes + place
        } else {
            EN_DIRECT_MAX
        };
        let texte = &texte[..place];
        if !texte.is_empty() {
            ecoute.sortie(texte);
        }
    }
}

/// Les octets de `octets` jusqu'au dernier caractère entier ; un retour chariot final attend de savoir ce qui le suit.
fn entiers(octets: &[u8]) -> usize {
    let fin = sortie::entiers(octets);
    if octets[..fin].last() == Some(&b'\r') {
        fin - 1
    } else {
        fin
    }
}

#[cfg(test)]
mod essais {
    use std::sync::Mutex;

    use super::*;
    use axolithe_machine::console::UTF_8;

    #[derive(Default)]
    struct Recu(Mutex<Vec<String>>);

    impl Ecoute for Recu {
        fn sortie(&self, texte: &str) {
            self.0.lock().unwrap().push(texte.to_owned());
        }
    }

    #[test]
    fn un_caractere_coupe_ou_une_fin_de_ligne_attend_l_envoi_suivant() {
        let ecrit = "Été\r\n🎬 fini\r\n".as_bytes();
        for coupe in 0..=ecrit.len() {
            let (mut direct, recu) = (Direct::new(UTF_8), Recu::default());
            direct.dire(&ecrit[..coupe], false, &recu);
            direct.dire(ecrit, true, &recu);
            let recu = recu.0.into_inner().unwrap();
            assert_eq!(recu.concat(), "Été\n🎬 fini\n", "coupé à {coupe}");
            assert!(
                recu.iter()
                    .all(|texte| !texte.is_empty() && !texte.contains('\u{fffd}'))
            );
        }
        // Ce qui n'est pas du texte ne retient rien ; un caractère jamais fini se voit à la fin.
        let (mut direct, recu) = (Direct::new(UTF_8), Recu::default());
        direct.dire(b"a\xffb", false, &recu);
        direct.dire(b"a\xffb\xc3", false, &recu);
        assert_eq!(recu.0.lock().unwrap().concat(), "a\u{fffd}b");
        direct.dire(b"a\xffb\xc3", true, &recu);
        assert_eq!(recu.0.into_inner().unwrap().concat(), "a\u{fffd}b\u{fffd}");
    }

    #[test]
    fn une_commande_bavarde_ne_dit_que_son_debut_en_direct() {
        let ecrit = "é".repeat(EN_DIRECT_MAX);
        let (mut direct, recu) = (Direct::new(UTF_8), Recu::default());
        direct.dire(&ecrit.as_bytes()[..100_001], false, &recu);
        direct.dire(ecrit.as_bytes(), true, &recu);
        let dit = recu.0.into_inner().unwrap().concat();
        assert!(dit.len() <= EN_DIRECT_MAX && dit.len() > EN_DIRECT_MAX - 4);
        // Par petits morceaux aussi.
        let (mut direct, recu) = (Direct::new(UTF_8), Recu::default());
        for fin in (0..=ecrit.len()).step_by(1000) {
            direct.dire(&ecrit.as_bytes()[..fin], false, &recu);
        }
        assert!(recu.0.into_inner().unwrap().concat().len() <= EN_DIRECT_MAX);
    }

    #[cfg(windows)]
    #[test]
    fn une_lecture_coupee_ne_passe_pas_pour_la_page_de_la_console() {
        // Le même texte en UTF-8 puis en page 850, coupé partout.
        let ecrit = "été 🎬 ".bytes().chain(*b"\x82t\x82 \x85\r\n").collect::<Vec<u8>>();
        for coupe in 0..=ecrit.len() {
            let (mut direct, recu) = (Direct::new(850), Recu::default());
            direct.dire(&ecrit[..coupe], false, &recu);
            direct.dire(&ecrit, true, &recu);
            assert_eq!(
                recu.0.into_inner().unwrap().concat(),
                "été 🎬 été à\n",
                "coupé à {coupe}"
            );
        }
    }
}
