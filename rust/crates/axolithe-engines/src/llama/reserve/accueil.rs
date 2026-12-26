//! Un sous-agent de plus : il commence quand la mémoire vive peut tenir sa conversation avec toutes les autres.

use std::time::Instant;

use axolithe_core::Annulation;

use super::compte::{Avis, Compte};
use super::vive::marge;
use super::{Porte, REGARD, Reserve, Vue, verrou};

/// Un sous-agent de plus n'est accueilli que si toutes les conversations peuvent encore s'allonger d'un huitième.
const CROISSANCE: f64 = 1.125;

impl Reserve {
    /// Un sous-agent qui n'a encore rien lu attend ici, avant de prendre une case, que la mémoire puisse tenir une conversation de
    /// plus : qui a commencé garde les cases.
    pub(in crate::llama) async fn accueillir(&self, porte: &Porte, qui: u64, arret: &Annulation) {
        let depuis = Instant::now();
        loop {
            let bouge = self.bouge.notified();
            let commencee = |compte: &Compte| compte.commencee(Some(qui));
            if verrou(&self.etat).compte.as_ref().is_none_or(commencee) {
                return;
            }
            let Some(vues) = porte.vues().await else { return };
            if self.accueille(&vues, qui, depuis) {
                return;
            }
            // Un autre a rendu son travail : ses points de reprise sont en mémoire vive, même quand il tient encore une place.
            if self.vider_une_finie(porte).await {
                continue;
            }
            tokio::select! {
                () = bouge => {}
                () = tokio::time::sleep(REGARD) => {}
                () = arret.annulee() => return,
            }
        }
    }

    async fn vider_une_finie(&self, porte: &Porte) -> bool {
        let _seul = self.etroite.lock().await;
        let Some(vues) = porte.vues().await else { return false };
        let finie = verrou(&self.etat)
            .compte
            .as_ref()
            .and_then(|compte| compte.a_vider(&vues));
        match finie {
            Some((place, jetons)) => self.liberer(porte, Avis::Effacer(place), jetons).await,
            None => false,
        }
    }

    fn accueille(&self, vues: &[Vue], qui: u64, depuis: Instant) -> bool {
        let mut etat = verrou(&self.etat);
        let garde = etat.garde(&self.lire_prise);
        let bloques = etat.bloques(vues, depuis);
        let (poids, vive) = (etat.poids, etat.vive);
        let Some(compte) = &etat.compte else { return true };
        let (a_une_place, rangees) = compte.vivantes(vues);
        if bloques || rangees.is_empty() || compte.commencee(Some(qui)) {
            return true;
        }
        // Il deviendra comme les autres, points de reprise compris, et celles qui ont une place peuvent avoir à la quitter.
        let ensemble = |jetons: &[u64]| -> f64 { jetons.iter().map(|jetons| poids.de(*jetons)).sum() };
        let toutes = ensemble(&a_une_place) + ensemble(&rangees);
        let points = (garde - ensemble(&rangees)).max(0.0);
        let combien = (a_une_place.len() + rangees.len()) as f64;
        let a_venir = ensemble(&a_une_place) + (toutes + points) / combien;
        let de_plus = (garde + a_venir) * CROISSANCE - garde;
        let ram = (self.lire_memoire)();
        garde + de_plus <= vive.remplie && ram.libre - de_plus >= marge(ram)
    }
}
