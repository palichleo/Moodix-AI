//! Une réflexion qui tourne en rond : le modèle réécrit le même passage, mot pour mot, et n'en sort plus. Vu le 23/12 avec
//! un modèle de 95 milliards réduit à 3 bits : dix-sept fois les mêmes lignes, jusqu'au bout de sa réflexion, sans que rien
//! ne se voie d'autre qu'un temps qui passe.
//!
//! Au troisième passage identique de suite, la réponse est arrêtée et redemandée sans réflexion. Comme pour un appel refait
//! (`repete`), seule l'identité compte, jamais la ressemblance : une réflexion qui hésite avance encore.
//!
//! Ce que le modèle écrit pour l'utilisateur, lui, peut avoir raison de se répéter (un tableau, une page), et cela se voit. Un
//! seul motif de quelques lettres sans fin (« //// », quand le calcul du moteur déraille) n'a pas cette raison : la réponse
//! s'arrête là, gardée. De même dans les paramètres d'un appel d'outil, que personne ne voit s'écrire : l'appel ne part pas.

/// Les octets qui ne doivent être que répétition, au moins : un brouillon de lignes toutes pareilles est plus court.
const REDITS: usize = 4_000;
/// Les derniers octets, cherchés d'abord : ils écartent presque toutes les périodes.
const DERNIERS: usize = 200;
/// Elle est regardée à chaque fois qu'elle a grandi d'autant.
const PAS: usize = 500;
/// Le plus long motif, en octets, qu'une réponse ne répète jamais ainsi : un tableau large ou une page vide sont plus variés.
const MOTIF: usize = 16;

/// Ce qu'on sait d'un texte que le modèle écrit : la réflexion d'un passage, ou sa réponse.
#[derive(Default)]
pub(super) struct EnRond {
    lue: usize,
    constate: bool,
}

impl EnRond {
    /// La réflexion telle qu'elle est écrite jusqu'ici : tourne-t-elle en rond ?
    pub(super) fn lire(&mut self, reflexion: &str) -> bool {
        self.regarder(reflexion, redite)
    }

    /// La réponse telle qu'elle est écrite jusqu'ici : n'est-elle plus qu'un motif sans fin ?
    pub(super) fn lire_la_reponse(&mut self, reponse: &str) -> bool {
        self.regarder(reponse, motif_sans_fin)
    }

    fn regarder(&mut self, texte: &str, en_rond: fn(&[u8]) -> bool) -> bool {
        if !self.constate && texte.len() >= self.lue + PAS {
            self.lue = texte.len();
            self.constate = en_rond(texte.as_bytes());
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

/// Les `REDITS` derniers octets de `texte` ne sont-ils qu'un même motif de `MOTIF` octets au plus ?
fn motif_sans_fin(texte: &[u8]) -> bool {
    let fin = texte.len();
    fin >= REDITS && (1..=MOTIF).any(|periode| texte[fin - REDITS + periode..] == texte[fin - REDITS..fin - periode])
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Lue comme elle arrive, par petits morceaux : à combien d'octets elle est constatée.
    fn constatee(reflexion: &str) -> Option<usize> {
        constatee_par(reflexion, EnRond::lire)
    }

    fn constatee_par(texte: &str, lire: fn(&mut EnRond, &str) -> bool) -> Option<usize> {
        let mut en_rond = EnRond::default();
        texte
            .char_indices()
            .map(|(rang, lettre)| rang + lettre.len_utf8())
            .find(|&fin| lire(&mut en_rond, &texte[..fin]))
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
    fn un_motif_sans_fin_arrete_une_reponse() {
        let debut = "Voici le code :\n";
        for motif in ["/", "é", "\n", "0, ", "attends, ", "0123456789abcdef"] {
            let vue = constatee_par(&(debut.to_string() + &motif.repeat(9_000)), EnRond::lire_la_reponse).unwrap();
            assert!(
                (REDITS..REDITS + debut.len() + 2 * PAS).contains(&vue),
                "{motif:?} : {vue}"
            );
        }
    }

    #[test]
    fn une_reponse_qui_a_raison_de_se_repeter_n_est_pas_touchee() {
        for reponse in [
            // Une ligne de tirets, un dessin : jamais aussi longs.
            format!("Avant.\n{}\nAprès.\n", "-".repeat(3_000)).repeat(3),
            // Le haut d'un tableau très large, puis des lignes vides de sens mais numérotées.
            format!("|{}\n", " --- |".repeat(200)).repeat(2) + &lignes(300, |n| format!("| {n} | 0 | 0 | 0 |\n")),
            // Une page : la même case, bien plus longue qu'un motif.
            "<div class=\"case\"></div>\n".repeat(400),
            "| phare | mer | 0 |\n".repeat(400),
        ] {
            assert!(reponse.len() > REDITS);
            assert_eq!(
                constatee_par(&reponse, EnRond::lire_la_reponse),
                None,
                "{}",
                &reponse[..60]
            );
        }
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
