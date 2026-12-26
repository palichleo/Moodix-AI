//! Les mots de l'aperçu, d'un passage au suivant. Le modèle relit la fenêtre à chaque passage ; ce que deux passages de
//! suite ont écrit pareil est sûr, et lui est redonné comme début de sa réponse : il n'écrit plus que la suite, et ce
//! qui est sûr ne change plus. Le dernier mot, peut-être coupé par la fin du son, attend le passage suivant.

/// Les mots de la fenêtre.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Accord {
    /// Ceux que deux passages ont écrits pareil.
    pub surs: Vec<String>,
    /// Tous ceux du dernier passage : ce que la page montre.
    pub vus: Vec<String>,
}

/// Un mot tel qu'il s'entend : sans sa casse ni sa ponctuation.
pub fn entendu(mot: &str) -> String {
    mot.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

pub fn mots(texte: &str) -> Vec<String> {
    texte.split_whitespace().map(String::from).collect()
}

impl Accord {
    /// Un passage a écrit `texte` pour toute la fenêtre, qui finit sur de la voix : le dernier mot attend, avec la
    /// ponctuation que le modèle met au bout de tout ce qu'il écrit.
    pub fn lu(&mut self, texte: &str) {
        let mut lus = mots(texte);
        lus.pop();
        let communs = self
            .vus
            .iter()
            .zip(&lus)
            .take_while(|(avant, apres)| entendu(avant) == entendu(apres))
            .count();
        if communs > self.surs.len() {
            self.surs = lus[..communs].to_vec();
        }
        self.vus = if lus.len() < self.surs.len() {
            self.surs.clone()
        } else {
            lus
        };
    }

    /// La fenêtre est coupée : `texte` est ce qui a été dit avant la coupe, il ne changera plus. S'il y a des mots après
    /// elle, ceux déjà vus restent montrés jusqu'au passage suivant.
    pub fn ferme(&mut self, texte: &str, avant_des_mots: bool) -> String {
        let fermes = mots(texte);
        let apres = if avant_des_mots {
            self.vus.split_off(fermes.len().min(self.vus.len()))
        } else {
            Vec::new()
        };
        *self = Accord {
            surs: Vec::new(),
            vus: apres,
        };
        fermes.join(" ")
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn deux_passages_d_accord_rendent_un_mot_sur() {
        let mut accord = Accord::default();
        accord.lu("Un phare isolé sur.");
        assert_eq!((accord.surs.len(), accord.vus.join(" ")), (0, "Un phare isolé".into()));
        accord.lu("Un phare isolé, sur son rocher.");
        assert_eq!(accord.surs.join(" "), "Un phare isolé,");
        assert_eq!(accord.vus.join(" "), "Un phare isolé, sur son");
        // Un passage qui se dédit ne retire pas ce qui est sûr.
        accord.lu("Un phare.");
        assert_eq!((accord.surs.len(), accord.vus.len()), (3, 3));
    }

    #[test]
    fn la_coupe_fige_ce_qui_la_precede_et_garde_la_suite() {
        let mut accord = Accord::default();
        accord.lu("Dans un style rétro. Compose une musique calme.");
        assert_eq!(accord.ferme("Dans un style rétro.", true), "Dans un style rétro.");
        assert_eq!(accord.vus.join(" "), "Compose une musique");
        assert!(accord.surs.is_empty());
        // Plus rien après la coupe : un mot vu en trop part avec elle.
        assert_eq!(accord.ferme("Compose une.", false), "Compose une.");
        assert_eq!(accord, Accord::default());
    }
}
