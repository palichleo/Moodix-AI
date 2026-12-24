//! Un délai qui ne compte pas la mise en veille : l'horloge de Windows avance pendant qu'elle dort. Deux heures de veille
//! au milieu d'une création dépassaient son heure d'un coup, et le moteur était arrêté au réveil.

use std::time::Duration;

/// Attendu pas à pas : une veille ne coûte que le pas où elle tombe.
const PAS: Duration = Duration::from_secs(5);

/// Attend `delai` de temps éveillé.
pub(super) async fn attendre(delai: Duration) {
    let mut reste = delai;
    while !reste.is_zero() {
        let pas = reste.min(PAS);
        tokio::time::sleep(pas).await;
        reste -= pas;
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn deux_heures_de_veille_ne_comptent_pas_dans_l_heure_d_une_creation() {
        const HEURE: Duration = Duration::from_secs(3600);
        let depart = tokio::time::Instant::now();
        let delai = tokio::spawn(attendre(HEURE));
        tokio::task::yield_now().await;
        tokio::time::advance(2 * HEURE).await;
        delai.await.unwrap();
        assert!(depart.elapsed() >= 3 * HEURE - PAS, "{:?}", depart.elapsed());
    }
}
