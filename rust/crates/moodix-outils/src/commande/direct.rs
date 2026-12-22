//! Ce qu'une commande écrit, dit pendant qu'elle tourne : le texte ajouté depuis la fois d'avant, sans couper un
//! caractère ni une fin de ligne, et jamais plus que `EN_DIRECT_MAX` octets pour une commande. Le reste se lit à sa fin.

use std::time::Duration;

use crate::accord::Ecoute;
use crate::taille::coupure_avant;

/// Le temps entre deux envois.
pub const PAS: Duration = Duration::from_millis(200);
/// Ce qui est dit d'une commande pendant qu'elle tourne, au plus.
pub const EN_DIRECT_MAX: usize = 64 * 1024;

/// Où en est ce qui a été dit.
#[derive(Default)]
pub struct Direct {
    /// Les octets de la sortie déjà passés, et ceux du texte envoyé.
    lus: usize,
    envoyes: usize,
}

impl Direct {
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
        let texte = String::from_utf8_lossy(&nouveau[..garde]).replace("\r\n", "\n");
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
    let mut fin = octets.len();
    // Le début du dernier caractère est à trois octets de la fin au plus.
    for recul in 1..=octets.len().min(3) {
        let octet = octets[octets.len() - recul];
        if octet & 0b1100_0000 == 0b1000_0000 {
            continue;
        }
        let taille = match octet {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => 1,
        };
        if taille > recul {
            fin -= recul;
        }
        break;
    }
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
            let (mut direct, recu) = (Direct::default(), Recu::default());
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
        let (mut direct, recu) = (Direct::default(), Recu::default());
        direct.dire(b"a\xffb", false, &recu);
        direct.dire(b"a\xffb\xc3", false, &recu);
        assert_eq!(recu.0.lock().unwrap().concat(), "a\u{fffd}b");
        direct.dire(b"a\xffb\xc3", true, &recu);
        assert_eq!(recu.0.into_inner().unwrap().concat(), "a\u{fffd}b\u{fffd}");
    }

    #[test]
    fn une_commande_bavarde_ne_dit_que_son_debut_en_direct() {
        let ecrit = "é".repeat(EN_DIRECT_MAX);
        let (mut direct, recu) = (Direct::default(), Recu::default());
        direct.dire(&ecrit.as_bytes()[..100_001], false, &recu);
        direct.dire(ecrit.as_bytes(), true, &recu);
        let dit = recu.0.into_inner().unwrap().concat();
        assert!(dit.len() <= EN_DIRECT_MAX && dit.len() > EN_DIRECT_MAX - 4);
        // Par petits morceaux aussi.
        let (mut direct, recu) = (Direct::default(), Recu::default());
        for fin in (0..=ecrit.len()).step_by(1000) {
            direct.dire(&ecrit.as_bytes()[..fin], false, &recu);
        }
        assert!(recu.0.into_inner().unwrap().concat().len() <= EN_DIRECT_MAX);
    }
}
