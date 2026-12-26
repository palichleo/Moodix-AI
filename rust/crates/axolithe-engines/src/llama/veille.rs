//! Pendant qu'un modèle s'ouvre, ce qu'il doit encore prendre tient-il ? llama.cpp réserve la place des poids sur chaque
//! carte, lit le fichier, puis seulement demande celle de la conversation et des calculs. Si un autre programme l'a prise
//! entre-temps, l'ouverture échoue à la fin, ou déborde en mémoire vive et le modèle est lent. Elle est arrêtée dès que
//! c'est sûr, et l'essai suivant part de la place qu'il voit. Au moindre doute (une lecture qui ne se voit pas, comme sans
//! le chargement allégé, ou une carte que personne ne lit), l'ouverture finit.

use axolithe_models::placement::{GIO, MIO, Suite};

/// Le moteur a lu au moins cela : l'en-tête et le vocabulaire sont passés, la place des poids est réservée partout.
const COMMENCEE: f64 = 512.0 * MIO;
/// Au-delà de cette part des poids lus, il a pu commencer à prendre la suite.
const PRESQUE_FINIE: f64 = 0.95;
/// Ce que nos comptes peuvent avoir de trop, sur une carte et en mémoire vive.
const ERREUR_CARTE: f64 = 256.0 * MIO;
const ERREUR_VIVE: f64 = GIO;
/// Vu autant de fois de suite : un creux d'un instant ne compte pas.
const DE_SUITE: u32 = 2;

pub(super) struct Veille {
    suite: Suite,
    vus: u32,
}

impl Veille {
    pub(super) fn new(suite: Suite) -> Self {
        Veille { suite, vus: 0 }
    }

    /// Les poids sont presque lus (`lus` : ce que le moteur a lu depuis son départ) : ce qui est libre ne dit plus rien.
    pub(super) fn finie(&self, lus: f64) -> bool {
        lus >= self.suite.a_lire * PRESQUE_FINIE
    }

    /// Faut-il arrêter cette ouverture ? `cartes` (dans l'ordre de la suite) et `vive` : ce qui est libre.
    pub(super) fn arreter(&mut self, lus: f64, cartes: &[Option<f64>], vive: f64) -> bool {
        let manque = |libre: f64, suite: f64, erreur: f64| libre + erreur < suite * 0.95;
        let sur_une_carte = cartes.iter().zip(&self.suite.cartes);
        let manque = lus >= COMMENCEE
            && !self.finie(lus)
            && (manque(vive, self.suite.vive, ERREUR_VIVE)
                || sur_une_carte
                    .into_iter()
                    .any(|(libre, suite)| libre.is_some_and(|libre| manque(libre, *suite, ERREUR_CARTE))));
        self.vus = if manque { self.vus + 1 } else { 0 };
        self.vus >= DE_SUITE
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Deux cartes qui prendront 4 et 2 Go, une conversation de 3 Go en mémoire vive, 20 Go à lire.
    fn veille() -> Veille {
        Veille::new(Suite {
            cartes: vec![4.0 * GIO, 2.0 * GIO],
            vive: 3.0 * GIO,
            a_lire: 20.0 * GIO,
        })
    }

    fn deux_fois(lus: f64, cartes: [Option<f64>; 2], vive: f64) -> bool {
        let mut veille = veille();
        let cartes = cartes.map(|libre| libre.map(|libre| libre * GIO));
        let premiere = veille.arreter(lus * GIO, &cartes, vive * GIO);
        assert!(!premiere, "un seul creux n'arrête rien");
        veille.arreter(lus * GIO, &cartes, vive * GIO)
    }

    #[test]
    fn une_ouverture_dont_la_suite_ne_tient_plus_est_arretee() {
        assert!(deux_fois(5.0, [Some(3.0), Some(8.0)], 20.0));
        assert!(deux_fois(5.0, [Some(8.0), Some(1.0)], 20.0));
        assert!(deux_fois(5.0, [Some(8.0), Some(8.0)], 1.5));
    }

    #[test]
    fn au_moindre_doute_elle_finit() {
        // Juste, à l'erreur de nos comptes près.
        assert!(!deux_fois(5.0, [Some(4.0), Some(2.0)], 3.0));
        assert!(!deux_fois(5.0, [Some(3.7), Some(1.8)], 2.2));
        // La lecture ne se voit pas (un fichier lu à la demande), commence à peine, ou finit : la suite a pu être prise.
        assert!(!deux_fois(0.0, [Some(0.1), Some(0.1)], 0.1));
        assert!(!deux_fois(0.4, [Some(0.1), Some(0.1)], 0.1));
        assert!(!deux_fois(19.5, [Some(0.1), Some(0.1)], 0.1));
        assert!(veille().finie(19.5 * GIO) && !veille().finie(18.0 * GIO));
        // Une carte que personne ne lit.
        assert!(!deux_fois(5.0, [None, None], 20.0));
        // Un creux, la place revenue, un autre creux.
        let mut veille = veille();
        let creux = [Some(GIO), Some(GIO)];
        let large = [Some(9.0 * GIO), Some(9.0 * GIO)];
        for cartes in [&creux, &large, &creux] {
            assert!(!veille.arreter(5.0 * GIO, cartes, 20.0 * GIO));
        }
        // Rien d'attendu en mémoire vive : elle ne compte pas.
        let mut sans = Veille::new(Suite {
            cartes: vec![GIO],
            vive: 0.0,
            a_lire: 20.0 * GIO,
        });
        assert!(!sans.arreter(5.0 * GIO, &[Some(9.0 * GIO)], 0.0) && !sans.arreter(5.0 * GIO, &[Some(9.0 * GIO)], 0.0));
    }
}
