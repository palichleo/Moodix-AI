//! Combien de temps un modèle a pour s'ouvrir : tant que son chargement avance, il continue. Un gros modèle sur un disque
//! lent met plus de cinq minutes ; un moteur bloqué, lui, ne donne plus aucun signe.

use std::time::{Duration, Instant};

/// Sans un signe pendant ce temps, le chargement est arrêté.
const SANS_SIGNE: Duration = Duration::from_secs(300);
/// Et de toute façon après ce temps : un autre programme peut faire bouger la mémoire sans fin.
const EN_TOUT: Duration = Duration::from_secs(45 * 60);
/// Une mémoire qui bouge de moins que cela n'est pas un signe.
const PAS: f64 = 128.0 * 1024.0 * 1024.0;

/// Ce qu'un chargement fait bouger : les lignes que le moteur écrit, la mémoire vive libre, la mémoire de la carte.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Signes {
    pub lignes: u64,
    pub vive: f64,
    pub carte: f64,
}

pub struct Patience {
    debut: Instant,
    dernier: Instant,
    vus: Signes,
}

impl Patience {
    pub fn new(maintenant: Instant, vus: Signes) -> Self {
        Patience {
            debut: maintenant,
            dernier: maintenant,
            vus,
        }
    }

    /// Faut-il encore attendre, avec ces signes ?
    pub fn encore(&mut self, maintenant: Instant, signes: Signes) -> bool {
        let bouge = |avant: f64, apres: f64| (avant - apres).abs() >= PAS;
        if signes.lignes != self.vus.lignes || bouge(self.vus.vive, signes.vive) || bouge(self.vus.carte, signes.carte)
        {
            self.vus = signes;
            self.dernier = maintenant;
        }
        maintenant - self.dernier < SANS_SIGNE && maintenant - self.debut < EN_TOUT
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_chargement_qui_avance_continue_et_un_moteur_bloque_est_arrete() {
        let debut = Instant::now();
        let a = |secondes: u64| debut + Duration::from_secs(secondes);
        let signes = |lignes: u64, vive: f64, carte: f64| Signes {
            lignes,
            vive: vive * PAS,
            carte: carte * PAS,
        };
        let mut patience = Patience::new(debut, signes(1, 100.0, 0.0));
        // Un disque lent : la mémoire vive se remplit, puis la carte, puis une ligne ; vingt minutes en tout.
        assert!(patience.encore(a(290), signes(1, 90.0, 0.0)));
        assert!(patience.encore(a(580), signes(1, 90.0, 2.0)));
        assert!(patience.encore(a(870), signes(2, 90.0, 2.0)));
        // Presque rien ne bouge : ce n'est pas un signe.
        assert!(patience.encore(a(1100), signes(2, 90.5, 2.2)));
        assert!(!patience.encore(a(1171), signes(2, 90.5, 2.2)));
        // Un signe à chaque fois ne dure pas toujours.
        let mut patience = Patience::new(debut, signes(0, 0.0, 0.0));
        assert!((1..45).all(|minute| patience.encore(a(minute * 60), signes(minute, 0.0, 0.0))));
        assert!(!patience.encore(a(45 * 60), signes(45, 0.0, 0.0)));
    }
}
