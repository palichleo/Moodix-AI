//! « Automatique » : la dictée va sur la carte qui a la place au moment où l'on dicte, sinon au processeur, sans rien en
//! dire. Elle y est l'invitée des autres : une création, le modèle de chat qui s'ouvre, un jeu qui commence, et elle en
//! part ; la dictée suivante redemande.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;

use super::Dictee;
use crate::etat::EtatModele;

/// Chargée sur une carte, elle regarde si la place y manque : assez souvent pour un jeu qui commence.
const REGARD: Duration = Duration::from_secs(20);

/// Ce que le serveur sait des cartes maintenant.
pub struct Cartes {
    /// Une carte a-t-elle la place pour ces octets de modèle ? Le serveur retient laquelle, et la dictée s'y charge.
    pub libre: Arc<dyn Fn(u64) -> BoxFuture<'static, bool> + Send + Sync>,
    /// La carte où elle tourne manque-t-elle de place pour les autres ?
    pub a_l_etroit: Arc<dyn Fn() -> BoxFuture<'static, bool> + Send + Sync>,
}

impl Dictee {
    /// En Automatique, où cette dictée tourne.
    pub(super) async fn place_automatique(&self) -> &'static str {
        {
            let mut interne = self.interne();
            interne.note.clear();
            // Refusée tout à l'heure : redemandée une fois le moteur reposé.
            if interne.carte_refusee {
                return "cpu";
            }
        }
        // Déjà là : sa propre mémoire compterait contre elle.
        if self.place() == Some("gpu") && self.options.moteur.etat_seul() == EtatModele::Ready {
            return "gpu";
        }
        let Some(cartes) = self.options.automatique.as_ref() else {
            return "cpu";
        };
        if self.sur_la_carte().is_some() && (cartes.libre)(self.octets()).await {
            "gpu"
        } else {
            "cpu"
        }
    }

    /// Sur une carte où personne ne l'a mise à la main.
    pub fn invitee(&self) -> bool {
        self.interne().automatique && self.place() == Some("gpu")
    }

    /// Le modèle de chat s'ouvre, et compte ce que les cartes ont de libre : l'invitée en part d'abord, une fois la dictée
    /// qui s'écrit finie.
    pub async fn s_effacer(&self) {
        if self.invitee() {
            let _tour = self.tour().await;
            if self.invitee() {
                self.arreter_ici().await;
            }
        }
    }

    /// Le moteur attend la dictée suivante : jusqu'au bout de `delai`, ou jusqu'à ce que sa carte manque de place. Faux :
    /// une autre dictée est passée.
    pub(super) async fn reposer(self: Arc<Self>, numero: u64, delai: Duration) -> bool {
        let (fin, dictee) = (Instant::now() + delai, Arc::downgrade(&self));
        drop(self);
        loop {
            let reste = fin.saturating_duration_since(Instant::now());
            tokio::time::sleep(reste.min(REGARD)).await;
            let Some(dictee) = dictee.upgrade() else {
                return false;
            };
            if dictee.repos.load(Ordering::SeqCst) != numero {
                return false;
            }
            if Instant::now() >= fin {
                return true;
            }
            if dictee.invitee()
                && let Some(cartes) = &dictee.options.automatique
                && (cartes.a_l_etroit)().await
            {
                return true;
            }
        }
    }
}
