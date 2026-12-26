//! La mémoire qu'un modèle demande à ses cartes, telle que son moteur la compte sans rien charger (`llama-fit-params
//! --fit-print on`) : elle vaut pour toute architecture. Les formules de `moe` sont le secours, quand il se tait.

use serde::{Deserialize, Serialize};

use crate::placement::MIO;

/// Le modèle entier sur ses cartes, en octets : ses poids, sa conversation, et les tampons où une carte calcule.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Mesure {
    pub poids: f64,
    pub contexte: f64,
    pub calcul: f64,
}

impl Mesure {
    /// Ce que l'outil écrit, en Mio : une ligne par carte (« CUDA0 13699 4524 554 »), puis la mémoire vive (« Host … »).
    /// Rien quand il ne nomme aucune carte.
    pub fn lire(sortie: &str) -> Option<Mesure> {
        let mut trouvee: Option<Mesure> = None;
        for ligne in sortie.lines() {
            let mots: Vec<&str> = ligne.split_whitespace().collect();
            let [nom, poids, contexte, calcul] = mots[..] else {
                continue;
            };
            let (Ok(poids), Ok(contexte), Ok(calcul)) =
                (poids.parse::<u32>(), contexte.parse::<u32>(), calcul.parse::<u32>())
            else {
                continue;
            };
            if nom == "Host" || nom.starts_with("CPU") {
                continue;
            }
            let octets = |mio: u32| f64::from(mio) * MIO;
            let mesure = trouvee.get_or_insert_default();
            mesure.poids += octets(poids);
            mesure.contexte += octets(contexte);
            mesure.calcul = mesure.calcul.max(octets(calcul));
        }
        trouvee
    }

    pub fn total(self) -> f64 {
        self.poids + self.contexte + self.calcul
    }

    /// La même pour une conversation de `vers` jetons au lieu de `de` : sa place suit sa longueur ; les tampons sont comptés
    /// aussi grands.
    pub fn pour(self, de: u32, vers: u32) -> Self {
        Mesure {
            contexte: self.contexte * f64::from(vers) / f64::from(de),
            ..self
        }
    }

    /// À `part` du chemin (de 0 à 1) vers `autre`, comptée pour une conversation plus longue : la place de celle-ci suit ;
    /// les tampons, qui peuvent monter d'une marche, sont comptés aussi grands que les siens.
    pub fn vers(self, autre: Mesure, part: f64) -> Self {
        Mesure {
            poids: self.poids,
            contexte: self.contexte + (autre.contexte - self.contexte) * part,
            calcul: self.calcul.max(autre.calcul),
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_memoire_que_dit_le_moteur_se_lit() {
        let deux = "CUDA0 13699 4524 554 \nCUDA1 6464 1938 920 \nHost 13700 0 315\n";
        assert_eq!(
            Mesure::lire(deux),
            Some(Mesure {
                poids: 20163.0 * MIO,
                contexte: 6462.0 * MIO,
                calcul: 920.0 * MIO,
            })
        );
        // Aucune carte vue, l'ancien format, une panne : rien n'est su.
        for rien in ["Host 35226 694 606\n", "-c 131072 -ngl 29\n", ""] {
            assert_eq!(Mesure::lire(rien), None, "{rien}");
        }
    }

    #[test]
    fn entre_deux_comptes_la_conversation_suit_sa_longueur() {
        let compte = |contexte, calcul| Mesure {
            poids: 20_000.0,
            contexte,
            calcul,
        };
        let (une, quatre) = (compte(3000.0, 500.0), compte(3900.0, 900.0));
        assert_eq!(une.vers(quatre, 2.0 / 3.0), compte(3600.0, 900.0));
        assert_eq!(une.pour(32_768, 65_536), compte(6000.0, 500.0));
    }
}
