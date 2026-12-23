//! Une réflexion qui tourne en rond : le modèle réécrit le même passage, mot pour mot, et n'en sort plus. Vu le 23/12 avec
//! un modèle de 95 milliards réduit à 3 bits : dix-sept fois les mêmes lignes, jusqu'au bout de sa réflexion, sans que rien
//! ne se voie d'autre qu'un temps qui passe.
//!
//! Au troisième passage identique de suite, la réponse est arrêtée et redemandée sans réflexion. Comme pour un appel refait
//! (`repete`), seule l'identité compte, jamais la ressemblance : une réflexion qui hésite avance encore. Ce que le modèle
//! écrit pour l'utilisateur n'est pas regardé : un tableau ou une page peuvent avoir raison de se répéter, et cela se voit.

/// Les octets qui ne doivent être que répétition, au moins : un brouillon de lignes toutes pareilles est plus court.
const REDITS: usize = 4_000;
/// Les derniers octets, cherchés d'abord : ils écartent presque toutes les périodes.
const DERNIERS: usize = 200;
/// Elle est regardée à chaque fois qu'elle a grandi d'autant.
const PAS: usize = 500;

/// Ce qu'on sait de la réflexion d'un passage.
#[derive(Default)]
pub(super) struct EnRond {
    lue: usize,
    constate: bool,
}

impl EnRond {
    /// La réflexion telle qu'elle est écrite jusqu'ici : tourne-t-elle en rond ?
    pub(super) fn lire(&mut self, reflexion: &str) -> bool {
        if !self.constate && reflexion.len() >= self.lue + PAS {
            self.lue = reflexion.len();
            self.constate = redite(reflexion.as_bytes());
        }
        self.constate
    }

    pub(super) fn constate(&self) -> bool {
        self.constate
    }
}

/// La fin de `texte` est-elle le même passage, au moins trois fois de suite et sur `REDITS` octets ?
fn redite(texte: &[u8]) -> bool {
    let fin = texte.len();
    // Les `n` derniers octets sont-ils aussi ceux d'une période plus haut ?
    let pareils =
        |n: usize, periode: usize| fin >= n + periode && texte[fin - n..] == texte[fin - n - periode..fin - periode];
    (1..=fin / 3).any(|periode| pareils(DERNIERS, periode) && pareils(REDITS.max(2 * periode), periode))
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Lue comme elle arrive, par petits morceaux : à combien d'octets elle est constatée.
    fn constatee(reflexion: &str) -> Option<usize> {
        let mut en_rond = EnRond::default();
        reflexion
            .char_indices()
            .map(|(rang, lettre)| rang + lettre.len_utf8())
            .find(|&fin| en_rond.lire(&reflexion[..fin]))
    }

    fn lignes(combien: usize, ligne: impl Fn(usize) -> String) -> String {
        (0..combien).map(ligne).collect()
    }

    #[test]
    fn le_meme_passage_trois_fois_de_suite_tourne_en_rond() {
        let debut = lignes(60, |n| format!("D'abord, l'idée {n} : un phare vu de la mer. "));
        let passage = lignes(80, |n| format!("Peut-être montrer l'écume {n} ? "));
        assert_eq!(constatee(&(debut.clone() + &passage.repeat(2))), None);
        let vue = constatee(&(debut.clone() + &passage.repeat(9))).unwrap();
        let trois = debut.len() + 3 * passage.len();
        assert!((trois..trois + 2 * PAS).contains(&vue), "{vue}, {trois}");
        // Un mot sans fin en est un aussi.
        assert!(constatee(&(debut + &"attends, ".repeat(900))).is_some());
    }

    #[test]
    fn une_reflexion_qui_avance_ne_tourne_pas_en_rond() {
        // Des lignes qui se ressemblent, un brouillon de cases toutes pareilles, un passage repris avec un mot changé.
        let brouillon = "<div class=\"case\"></div>\n".repeat(100);
        let essais = lignes(30, |n| {
            lignes(20, |k| {
                format!("Essai {n}, point {k} : garder le phare, revoir la mer. ")
            })
        });
        for reflexion in [
            lignes(400, |n| format!("| {n} | phare | {} |\n", n * 7)),
            format!("Je l'écris.\n{brouillon}Voilà.\n").repeat(2),
            essais,
        ] {
            assert!(reflexion.len() > REDITS);
            assert_eq!(constatee(&reflexion), None, "{}", &reflexion[..80]);
        }
    }
}
