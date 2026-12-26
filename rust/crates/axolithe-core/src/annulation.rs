//! Un signal d'arrêt partagé : le travail le lit (`est_annulee`) ou l'attend (`annulee`), qui l'arrête le donne
//! (`annuler`). Il ne revient jamais en arrière.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tokio::sync::Notify;

#[derive(Debug, Clone, Default)]
pub struct Annulation {
    interieur: Arc<Interieur>,
}

#[derive(Debug, Default)]
struct Interieur {
    donnee: AtomicBool,
    reveil: Notify,
}

impl Annulation {
    pub fn new() -> Self {
        Annulation::default()
    }

    pub fn annuler(&self) {
        self.interieur.donnee.store(true, Ordering::SeqCst);
        self.interieur.reveil.notify_waiters();
    }

    pub fn est_annulee(&self) -> bool {
        self.interieur.donnee.load(Ordering::SeqCst)
    }

    /// Rend la main une fois l'arrêt donné (aussitôt s'il l'est déjà).
    pub async fn annulee(&self) {
        loop {
            let reveil = self.interieur.reveil.notified();
            tokio::pin!(reveil);
            // Inscrit avant de lire le drapeau : un arrêt donné entre les deux n'est jamais manqué.
            reveil.as_mut().enable();
            if self.est_annulee() {
                return;
            }
            reveil.await;
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn l_attente_finit_quand_l_arret_est_donne() {
        let annulation = Annulation::new();
        let attente = tokio::spawn({
            let annulation = annulation.clone();
            async move { annulation.annulee().await }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!attente.is_finished());
        annulation.annuler();
        tokio::time::timeout(axolithe_essais::AU_PLUS, attente)
            .await
            .unwrap()
            .unwrap();
        assert!(annulation.est_annulee());
    }

    #[tokio::test]
    async fn un_arret_deja_donne_rend_la_main_aussitot() {
        let annulation = Annulation::new();
        annulation.annuler();
        tokio::time::timeout(Duration::from_millis(100), annulation.annulee())
            .await
            .unwrap();
    }
}
