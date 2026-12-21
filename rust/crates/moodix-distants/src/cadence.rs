//! La cadence d'un modèle distant (21/12) : combien de réponses il reçoit à la fois. Elle part de `DEPART`, perd une
//! case à chaque refus pour trop de demandes (429, jamais moins d'une), et en regagne une après `REUSSIES_POUR_UNE`
//! réponses réussies de suite (jamais plus de `MAX`). Rien n'est tiré d'une machine : seul le service le dit. Un autre
//! modèle choisi repart de `DEPART`.

use std::sync::Mutex;

/// Les cases d'un service dont on ne sait rien encore.
pub const DEPART: u16 = 4;
/// Les cases au plus.
pub const MAX: u16 = 8;
/// Les réponses réussies de suite qui rendent une case.
pub const REUSSIES_POUR_UNE: u32 = 20;

#[derive(Debug)]
struct Etat {
    modele: String,
    cases: u16,
    reussies: u32,
}

/// La cadence du modèle distant choisi.
#[derive(Debug)]
pub struct Cadence(Mutex<Etat>);

impl Default for Cadence {
    fn default() -> Self {
        Cadence(Mutex::new(Etat {
            modele: String::new(),
            cases: DEPART,
            reussies: 0,
        }))
    }
}

impl Cadence {
    fn etat(&self, modele: &str) -> std::sync::MutexGuard<'_, Etat> {
        let mut etat = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if etat.modele != modele {
            *etat = Etat {
                modele: modele.to_string(),
                cases: DEPART,
                reussies: 0,
            };
        }
        etat
    }

    /// Les réponses que `modele` reçoit à la fois.
    pub fn cases(&self, modele: &str) -> u16 {
        self.etat(modele).cases
    }

    /// `modele` a refusé une réponse pour trop de demandes : une case de moins.
    pub fn trop(&self, modele: &str) {
        let mut etat = self.etat(modele);
        etat.cases = etat.cases.saturating_sub(1).max(1);
        etat.reussies = 0;
    }

    /// Une réponse de `modele` réussie : après assez de suite, une case de plus.
    pub fn reussie(&self, modele: &str) {
        let mut etat = self.etat(modele);
        etat.reussies += 1;
        if etat.reussies >= REUSSIES_POUR_UNE {
            etat.reussies = 0;
            etat.cases = (etat.cases + 1).min(MAX);
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_refus_pour_trop_de_demandes_retire_une_case_et_assez_de_reussites_en_rendent_une() {
        let cadence = Cadence::default();
        assert_eq!(cadence.cases("claude"), DEPART);
        cadence.trop("claude");
        assert_eq!(cadence.cases("claude"), DEPART - 1);
        for _ in 0..DEPART + 3 {
            cadence.trop("claude");
        }
        assert_eq!(cadence.cases("claude"), 1, "jamais moins d'une");
        for _ in 0..REUSSIES_POUR_UNE - 1 {
            cadence.reussie("claude");
        }
        assert_eq!(cadence.cases("claude"), 1);
        cadence.reussie("claude");
        assert_eq!(cadence.cases("claude"), 2);
        // Un refus remet le compte des réussites à zéro.
        for _ in 0..REUSSIES_POUR_UNE - 1 {
            cadence.reussie("claude");
        }
        cadence.trop("claude");
        cadence.reussie("claude");
        assert_eq!(cadence.cases("claude"), 1);
        for _ in 0..REUSSIES_POUR_UNE * u32::from(MAX + 3) {
            cadence.reussie("claude");
        }
        assert_eq!(cadence.cases("claude"), MAX, "jamais plus de MAX");
    }

    #[test]
    fn un_autre_modele_repart_du_depart() {
        let cadence = Cadence::default();
        cadence.trop("claude");
        cadence.trop("claude");
        assert_eq!(cadence.cases("gpt"), DEPART);
        assert_eq!(cadence.cases("claude"), DEPART);
    }
}
