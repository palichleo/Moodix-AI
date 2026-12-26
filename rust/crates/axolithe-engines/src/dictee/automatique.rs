//! Où la dictée tourne : au premier clic, la carte qui a la place, sinon le processeur, sans rien en dire. Elle est
//! l'invitée de cette carte : une création, le modèle de chat qui s'ouvre, un jeu qui commence, et elle en part. Rien ne la
//! garde au processeur : chaque dictée redemande.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use axolithe_models::profils::AUTRES;
use futures_util::future::BoxFuture;

use super::Dictee;
use super::ecart::Vu;
use crate::etat::EtatModele;
use crate::llama::{environnement, sonde};

/// Chargée sur une carte, elle regarde si la place y manque : assez souvent pour un jeu qui commence.
const REGARD: Duration = Duration::from_secs(20);
/// Sans dictée, elle garde sa carte ce temps-là : elle la rend de toute façon à qui la demande.
const REPOS_SUR_CARTE: Duration = Duration::from_secs(30 * 60);

/// Une carte qui a la place.
#[derive(Debug, Clone, PartialEq)]
pub struct Carte {
    /// Son nom, pour la page (« RTX 4070 SUPER »).
    pub nom: String,
    /// Ce qu'elle a de libre, en octets.
    pub libre: f64,
    /// Sa place se relit pendant que la dictée y est (`a_l_etroit`).
    pub surveillee: bool,
}

/// Ce que le serveur sait des cartes maintenant.
pub struct Cartes {
    /// La carte où ce moteur a la place pour ces octets de modèle ; le serveur la retient, et la dictée s'y charge.
    pub libre: Arc<dyn Fn(PathBuf, u64) -> BoxFuture<'static, Option<Carte>> + Send + Sync>,
    /// La carte où elle tourne manque-t-elle de place pour les autres ?
    pub a_l_etroit: Arc<dyn Fn() -> BoxFuture<'static, bool> + Send + Sync>,
}

/// Les cartes que ce moteur voit, et leur mémoire, telles qu'il les dit ; aucune quand il ne répond pas.
pub async fn appareils(moteur: &Path) -> Vec<String> {
    let variables = environnement::natif(moteur, 999, &|nom: &str| std::env::var_os(nom));
    sonde::appareils(moteur, &variables).await.unwrap_or_default()
}

impl Dictee {
    /// Ce qu'elle prendra sur une carte, quand elle est installée, qu'un build l'y fait tourner et qu'elle n'y est pas encore.
    pub(crate) fn a_loger(&self) -> Option<f64> {
        let installee = self.fichiers().iter().all(|(_, _, la)| *la) && self.sur_la_carte().is_some();
        (installee && self.place() != Some("gpu")).then(|| self.octets() as f64 + AUTRES)
    }

    /// Où cette dictée tourne.
    pub(super) async fn choisir_sa_place(&self) -> &'static str {
        // Déjà là : sa propre mémoire compterait contre elle.
        if self.place() == Some("gpu") && self.options.moteur.etat_seul() == EtatModele::Ready {
            return "gpu";
        }
        let (Some(cartes), Some(build)) = (self.options.cartes.as_ref(), self.sur_la_carte()) else {
            return "cpu";
        };
        let Some(carte) = (cartes.libre)(build.chemin, self.octets()).await else {
            return "cpu";
        };
        let mut interne = self.interne();
        if interne.ecart.tient(carte.libre, Instant::now()) {
            return "cpu";
        }
        interne.carte = Some(carte);
        "gpu"
    }

    /// Ce qu'une dictée a pris pour s'écrire : une carte plus lente que le processeur se remarque.
    pub(super) fn retenir_l_allure(&self, secondes: f64, prises: Duration) {
        let mut interne = self.interne();
        let place = interne.en_marche.as_ref().map(|marche| marche.place);
        let libre = interne.carte.as_ref().map_or(0.0, |carte| carte.libre);
        // La première après un démarrage prépare aussi la carte : elle ne compte pas.
        if std::mem::replace(&mut interne.rodee, true) {
            let vu = Vu {
                sur_la_carte: place == Some("gpu"),
                allure: prises.as_secs_f64() / secondes.max(1.0),
                libre,
            };
            interne.ecart.voir(vu, Instant::now());
        }
    }

    /// Le modèle de chat s'ouvre, et compte ce que les cartes ont de libre : l'invitée en part d'abord, une fois la dictée
    /// qui s'écrit finie.
    pub async fn s_effacer(&self) {
        self.ceder().await;
    }

    /// Le moteur attend la dictée suivante : jusqu'au bout de son repos, ou jusqu'à ce que sa carte manque de place. Faux :
    /// une autre dictée est passée.
    pub(super) async fn reposer(self: Arc<Self>, numero: u64) -> bool {
        let sur_carte = self.place() == Some("gpu");
        let surveillee = sur_carte && self.interne().carte.as_ref().is_some_and(|carte| carte.surveillee);
        let delai = if surveillee {
            REPOS_SUR_CARTE
        } else {
            self.options.repos
        };
        let (fin, dictee) = (Instant::now() + delai, Arc::downgrade(&self));
        drop(self);
        loop {
            let reste = fin.saturating_duration_since(Instant::now());
            tokio::time::sleep(if surveillee { reste.min(REGARD) } else { reste }).await;
            let Some(dictee) = dictee.upgrade() else {
                return false;
            };
            if dictee.repos.load(Ordering::SeqCst) != numero {
                return false;
            }
            if Instant::now() >= fin {
                return true;
            }
            if let Some(cartes) = dictee.options.cartes.as_ref().filter(|_| surveillee)
                && (cartes.a_l_etroit)().await
            {
                return true;
            }
        }
    }
}
