//! Les clés d'une copie installée sous l'ancien nom : chacune passe sous le nouveau à sa première lecture.
//!
//! Le coffre de Windows peut répondre « écrite », la relire même, et ne plus l'avoir l'instant d'après, quand un autre
//! programme y écrit au même moment (mesuré : une clé sur cent, trois programmes ensemble). L'ancienne place garde donc la
//! sienne jusqu'à ce qu'une séance suivante retrouve la neuve : coupée ou gênée n'importe où, une clé est toujours quelque part.

use std::collections::HashSet;
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::{Coffre, NomDeCle};
use crate::Probleme;

/// Le coffre d'aujourd'hui, devant celui d'avant.
pub struct CoffreQuiPasse<N, A> {
    neuf: N,
    ancien: A,
    /// Les clés dont l'ancienne place n'est plus à vider de cette séance. Tenu pendant tout un passage : une clé changée au
    /// même moment n'est pas recouverte par celle d'avant.
    vues: Mutex<HashSet<NomDeCle>>,
}

impl<N: Coffre, A: Coffre> CoffreQuiPasse<N, A> {
    pub fn new(neuf: N, ancien: A) -> Self {
        CoffreQuiPasse {
            neuf,
            ancien,
            vues: Mutex::default(),
        }
    }

    fn vues(&self) -> MutexGuard<'_, HashSet<NomDeCle>> {
        self.vues.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Écrite sous le nouveau nom et relue ; retirée si elle n'est pas la même.
    fn copier(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        self.neuf.ecrire(cle, valeur)?;
        if self.neuf.lire(cle)?.as_deref() == Some(valeur) {
            return Ok(());
        }
        self.neuf.effacer(cle)
    }
}

impl<N: Coffre, A: Coffre> Coffre for CoffreQuiPasse<N, A> {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
        let mut vues = self.vues();
        if let Some(valeur) = self.neuf.lire(cle)? {
            // Posée par une séance d'avant, et toujours là : l'ancienne place peut la rendre.
            if vues.insert(cle)
                && let Err(probleme) = self.ancien.effacer(cle)
            {
                tracing::warn!("une clé est encore aux deux places : {probleme}");
            }
            return Ok(Some(valeur));
        }
        let Some(valeur) = self.ancien.lire(cle)? else {
            return Ok(None);
        };
        vues.insert(cle);
        // Un refus la laisse où elle est : elle sert quand même, et passera une autre fois.
        if let Err(probleme) = self.copier(cle, &valeur) {
            tracing::warn!("une clé reste à l'ancienne place : {probleme}");
        }
        Ok(Some(valeur))
    }

    /// Celle d'avant ne revient pas : l'ancienne place se vide tout de suite.
    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        let mut vues = self.vues();
        self.neuf.ecrire(cle, valeur)?;
        vues.insert(cle);
        self.ancien.effacer(cle)
    }

    /// Des deux : une clé retirée ne revient pas de l'ancienne place.
    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
        let _tenues = self.vues();
        self.ancien.effacer(cle)?;
        self.neuf.effacer(cle)
    }
}

#[cfg(test)]
mod essais {
    use super::super::CoffreEnMemoire;
    use super::*;
    use crate::Code;

    /// Un coffre qui refuse d'écrire, ou qui rend autre chose que ce qu'on lui a donné.
    struct Mauvais {
        refuse: bool,
        dedans: CoffreEnMemoire,
    }

    impl Coffre for Mauvais {
        fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
            self.dedans.lire(cle)
        }

        fn ecrire(&self, cle: NomDeCle, _valeur: &str) -> Result<(), Probleme> {
            if self.refuse {
                return Err(Probleme::new(Code::CoffreRefuse));
            }
            self.dedans.ecrire(cle, "abîmée")
        }

        fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
            self.dedans.effacer(cle)
        }
    }

    /// Le coffre d'une copie qui avait la clé de Claude sous l'ancien nom.
    fn chez_quelqu_un<N: Coffre>(neuf: N) -> CoffreQuiPasse<N, CoffreEnMemoire> {
        let ancien = CoffreEnMemoire::default();
        ancien.ecrire(NomDeCle::Claude, "d-avant").unwrap();
        CoffreQuiPasse::new(neuf, ancien)
    }

    /// La séance suivante, sur les mêmes places.
    fn relancer<N: Coffre, A: Coffre>(coffre: CoffreQuiPasse<N, A>) -> CoffreQuiPasse<N, A> {
        CoffreQuiPasse::new(coffre.neuf, coffre.ancien)
    }

    fn lue(coffre: &impl Coffre) -> Option<String> {
        coffre.lire(NomDeCle::Claude).unwrap()
    }

    #[test]
    fn une_cle_passe_et_l_ancienne_place_la_garde_jusqu_a_la_seance_suivante() {
        let coffre = chez_quelqu_un(CoffreEnMemoire::default());
        for _ in 0..2 {
            assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
            assert_eq!(lue(&coffre.neuf).as_deref(), Some("d-avant"));
            assert_eq!(lue(&coffre.ancien).as_deref(), Some("d-avant"));
        }
        let coffre = relancer(coffre);
        assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
        assert_eq!(lue(&coffre.ancien), None);
        assert_eq!(coffre.lire(NomDeCle::Runware).unwrap(), None);
    }

    #[test]
    fn une_cle_que_le_coffre_a_perdue_repasse() {
        let coffre = chez_quelqu_un(CoffreEnMemoire::default());
        assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
        coffre.neuf.effacer(NomDeCle::Claude).unwrap();
        let coffre = relancer(coffre);
        assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
        let coffre = relancer(coffre);
        assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
        assert_eq!(lue(&coffre.ancien), None);
    }

    #[test]
    fn une_cle_mal_ecrite_reste_a_l_ancienne_place() {
        for refuse in [true, false] {
            let mut coffre = chez_quelqu_un(Mauvais {
                refuse,
                dedans: CoffreEnMemoire::default(),
            });
            for _ in 0..3 {
                assert_eq!(lue(&coffre).as_deref(), Some("d-avant"));
                assert_eq!(lue(&coffre.ancien).as_deref(), Some("d-avant"));
                coffre = relancer(coffre);
            }
        }
    }

    #[test]
    fn une_cle_changee_ou_retiree_l_est_des_deux_places() {
        for changer in [
            (|coffre| coffre.ecrire(NomDeCle::Claude, "neuve")) as fn(&dyn Coffre) -> Result<(), Probleme>,
            |coffre| coffre.effacer(NomDeCle::Claude),
        ] {
            for deja_passee in [false, true] {
                let coffre = chez_quelqu_un(CoffreEnMemoire::default());
                if deja_passee {
                    lue(&coffre);
                }
                changer(&coffre).unwrap();
                assert_eq!(lue(&coffre.ancien), None);
                assert_ne!(lue(&coffre).as_deref(), Some("d-avant"));
            }
        }
    }
}
