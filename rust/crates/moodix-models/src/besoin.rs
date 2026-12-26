//! La mémoire qu'un modèle demande à ses cartes, telle que son moteur la compte sans rien charger (`llama-fit-params
//! --fit-print on`) : elle vaut pour toute architecture. Les formules de `moe` sont le secours, quand il se tait.

use serde::{Deserialize, Serialize};

use crate::gguf::Disposition;
use crate::moe::{self, TypeContexte};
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
}

/// Ce que le moteur a compté, pour chaque façon de garder la conversation.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Mesures {
    f16: Option<Mesure>,
    q8: Option<Mesure>,
    q4: Option<Mesure>,
}

impl Mesures {
    pub fn de(&self, genre: TypeContexte) -> Option<Mesure> {
        match genre {
            TypeContexte::F16 => self.f16,
            TypeContexte::Q8_0 => self.q8,
            TypeContexte::Q4_0 => self.q4,
        }
    }

    pub fn poser(&mut self, genre: TypeContexte, mesure: Option<Mesure>) {
        match genre {
            TypeContexte::F16 => self.f16 = mesure,
            TypeContexte::Q8_0 => self.q8 = mesure,
            TypeContexte::Q4_0 => self.q4 = mesure,
        }
    }

    /// Les mêmes pour une conversation de `vers` jetons au lieu de `de` : sa place suit sa longueur ; les tampons sont comptés
    /// aussi grands.
    pub fn pour(mut self, de: u32, vers: u32) -> Self {
        for mesure in [&mut self.f16, &mut self.q8, &mut self.q4].into_iter().flatten() {
            mesure.contexte *= f64::from(vers) / f64::from(de);
        }
        self
    }

    /// Les mêmes, avec les tampons de calcul d'`autres`.
    pub fn avec_les_tampons_de(mut self, autres: &Mesures) -> Self {
        for genre in [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0] {
            let deux = self.de(genre).zip(autres.de(genre));
            self.poser(
                genre,
                deux.map(|(sienne, autre)| Mesure {
                    calcul: autre.calcul,
                    ..sienne
                }),
            );
        }
        self
    }

    /// À `part` du chemin (de 0 à 1) vers `autres`, comptées pour une conversation plus longue : la place de celle-ci suit ;
    /// les tampons, qui peuvent monter d'une marche, sont comptés aussi grands que les leurs.
    pub fn vers(mut self, autres: &Mesures, part: f64) -> Self {
        for genre in [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0] {
            let entre = self.de(genre).zip(autres.de(genre)).map(|(une, autre)| Mesure {
                poids: une.poids,
                contexte: une.contexte + (autre.contexte - une.contexte) * part,
                calcul: une.calcul.max(autre.calcul),
            });
            self.poser(genre, entre);
        }
        self
    }

    /// Ce que la conversation prend de plus que dans `autres`, partagé en `parts`.
    pub fn de_plus_que(self, autres: &Mesures, parts: f64) -> Self {
        let mut reste = Mesures::default();
        for genre in [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0] {
            let de_plus = self.de(genre).zip(autres.de(genre)).map(|(sienne, autre)| Mesure {
                contexte: (sienne.contexte - autre.contexte).max(0.0) / parts,
                ..Mesure::default()
            });
            reste.poser(genre, de_plus);
        }
        reste
    }

    /// Les poids : les mêmes dans toutes.
    pub fn poids(&self) -> Option<f64> {
        [self.f16, self.q8, self.q4]
            .into_iter()
            .flatten()
            .map(|mesure| mesure.poids)
            .next()
    }

    /// Celles que le moteur n'a pas dites, d'après l'en-tête et les tenseurs du modèle.
    pub fn completees(mut self, disposition: &Disposition, jetons: f64) -> Self {
        for genre in [TypeContexte::F16, TypeContexte::Q8_0, TypeContexte::Q4_0] {
            if self.de(genre).is_none() {
                self.poser(genre, moe::estimer(disposition, jetons, genre));
            }
        }
        self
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
        let (mut une, mut quatre) = (Mesures::default(), Mesures::default());
        une.poser(TypeContexte::F16, Some(compte(3000.0, 500.0)));
        une.poser(TypeContexte::Q8_0, Some(compte(1500.0, 500.0)));
        quatre.poser(TypeContexte::F16, Some(compte(3900.0, 900.0)));
        let trois = une.vers(&quatre, 2.0 / 3.0);
        assert_eq!(trois.de(TypeContexte::F16), Some(compte(3600.0, 900.0)));
        // Ce qui n'est compté qu'une fois ne se devine pas.
        assert_eq!(trois.de(TypeContexte::Q8_0), None);
    }
}
