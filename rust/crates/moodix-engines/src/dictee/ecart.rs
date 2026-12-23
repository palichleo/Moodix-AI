//! Une carte laissée de côté : elle a refusé la dictée, ou l'écrit moins vite que le processeur (la carte d'un petit portable).
//! Jamais pour toujours : l'utilisateur ne peut pas la remettre lui-même.

use std::time::{Duration, Instant};

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;
/// Refusée, elle est redemandée après ce temps…
const APRES_UN_REFUS: Duration = Duration::from_secs(5 * 60);
/// … ou dès que sa place libre a changé d'autant.
const AUTRE_PLACE: f64 = GIO / 4.0;
/// Trop lente, elle l'est peut-être d'un jeu ou d'un rendu.
const APRES_UNE_LENTEUR: Duration = Duration::from_secs(60 * 60);
/// Une carte écrit une phrase en un vingtième de sa durée, un processeur en un quart : au-delà du tiers, elle se compare.
const LENTE: f64 = 1.0 / 3.0;

#[derive(Debug, Clone, Copy)]
struct Ecart {
    depuis: Instant,
    /// Ce que la carte avait de libre.
    libre: f64,
    refus: bool,
}

/// Une dictée écrite.
#[derive(Debug, Clone, Copy)]
pub struct Vu {
    pub sur_la_carte: bool,
    /// Les secondes prises par seconde dite.
    pub allure: f64,
    pub libre: f64,
}

/// Ce que la carte et le processeur ont montré depuis le lancement.
#[derive(Debug, Default)]
pub struct Ecarts {
    ecart: Option<Ecart>,
    carte: Option<f64>,
    processeur: Option<f64>,
}

impl Ecarts {
    /// La carte, avec `libre` octets de libres maintenant, est-elle encore à laisser de côté ?
    pub fn tient(&mut self, libre: f64, maintenant: Instant) -> bool {
        self.ecart = self.ecart.filter(|ecart| {
            let delai = if ecart.refus { APRES_UN_REFUS } else { APRES_UNE_LENTEUR };
            maintenant.duration_since(ecart.depuis) < delai
                && !(ecart.refus && (libre - ecart.libre).abs() >= AUTRE_PLACE)
        });
        self.ecart.is_some()
    }

    pub fn refuser(&mut self, libre: f64, maintenant: Instant) {
        self.ecart = Some(Ecart {
            depuis: maintenant,
            libre,
            refus: true,
        });
    }

    /// Une carte lente laisse sa place au processeur, le temps de comparer ; le plus rapide des deux la garde.
    pub fn voir(&mut self, vu: Vu, maintenant: Instant) {
        if vu.sur_la_carte {
            self.carte = Some(vu.allure);
            if vu.allure > LENTE && self.processeur.is_none_or(|processeur| processeur < vu.allure) {
                self.ecart = Some(Ecart {
                    depuis: maintenant,
                    libre: vu.libre,
                    refus: false,
                });
            }
        } else {
            self.processeur = Some(vu.allure);
            if self.carte.is_some_and(|carte| carte <= vu.allure) {
                self.ecart = self.ecart.filter(|ecart| ecart.refus);
            }
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn vu(sur_la_carte: bool, allure: f64) -> Vu {
        Vu {
            sur_la_carte,
            allure,
            libre: 0.0,
        }
    }

    #[test]
    fn un_refus_ne_dure_pas() {
        let debut = Instant::now();
        let mut ecarts = Ecarts::default();
        assert!(!ecarts.tient(8.0 * GIO, debut));
        ecarts.refuser(8.0 * GIO, debut);
        assert!(ecarts.tient(8.0 * GIO, debut + Duration::from_secs(60)));
        assert!(!ecarts.tient(8.0 * GIO, debut + APRES_UN_REFUS));
        // La place a changé : tout de suite.
        ecarts.refuser(8.0 * GIO, debut);
        assert!(!ecarts.tient(9.0 * GIO, debut));
        assert!(!ecarts.tient(8.0 * GIO, debut));
    }

    #[test]
    fn la_plus_rapide_des_deux_la_garde() {
        let debut = Instant::now();
        // Une vraie carte ne se compare même pas.
        let mut ecarts = Ecarts::default();
        ecarts.voir(vu(true, 0.05), debut);
        assert!(!ecarts.tient(GIO, debut));
        // Une carte lente, un processeur plus rapide : il la garde, une heure.
        ecarts.voir(vu(true, 0.6), debut);
        assert!(ecarts.tient(GIO, debut));
        ecarts.voir(vu(false, 0.25), debut);
        assert!(ecarts.tient(GIO, debut + APRES_UN_REFUS));
        assert!(!ecarts.tient(GIO, debut + APRES_UNE_LENTEUR));
        // Un processeur plus lent encore : la carte revient, et y reste.
        let mut ecarts = Ecarts::default();
        ecarts.voir(vu(true, 0.6), debut);
        ecarts.voir(vu(false, 0.9), debut);
        assert!(!ecarts.tient(GIO, debut));
        ecarts.voir(vu(true, 0.6), debut);
        assert!(!ecarts.tient(GIO, debut));
    }
}
