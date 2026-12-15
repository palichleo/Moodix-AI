//! Ce qui permet ou non de créer des images et des vidéos sur cette machine : le moteur demande une carte NVIDIA
//! (rust/PLAN.md, « Ce qui marchera sur chaque machine »). Sur un Mac, sans carte NVIDIA ou sans processeur x64,
//! l'état le dit, avec pourquoi, et rien n'est installé.

use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use moodix_core::Code;
use moodix_machine::commande::{self, Reponse};
use moodix_machine::composants::version_nvidia;

use super::environnement::{Os, Systeme};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Materiel {
    Possible,
    /// Pas ici : la raison, dite à l'utilisateur.
    Impossible(Code),
}

/// Ce que `nvidia-smi` dit des cartes (le nom, le pilote, la mémoire de chacune) ; rien s'il ne répond pas.
pub type InterrogerNvidia = Arc<dyn Fn() -> BoxFuture<'static, Option<Reponse>> + Send + Sync>;

/// `nvidia-smi`, pour de vrai.
pub fn nvidia_smi() -> InterrogerNvidia {
    Arc::new(|| {
        Box::pin(commande::executer(
            "nvidia-smi",
            &[
                "--query-gpu=name,driver_version,memory.total",
                "--format=csv,noheader,nounits",
            ],
            &[],
            Duration::from_secs(8),
        ))
    })
}

/// Ce que le système seul permet de dire, sans rien lancer.
pub fn selon_le_systeme(systeme: Systeme) -> Option<Materiel> {
    match (systeme.os, systeme.x64) {
        (Os::Mac, _) => Some(Materiel::Impossible(Code::CreationLocaleMac)),
        (Os::Autre, _) | (Os::Windows | Os::Linux, false) => Some(Materiel::Impossible(Code::CreationLocaleProcesseur)),
        (Os::Windows | Os::Linux, true) => None,
    }
}

/// Le matériel de cette machine : le système, puis une carte NVIDIA que `nvidia-smi` voit.
pub async fn materiel(systeme: Systeme, nvidia: &InterrogerNvidia) -> Materiel {
    if let Some(dit) = selon_le_systeme(systeme) {
        return dit;
    }
    let carte = nvidia()
        .await
        .filter(|reponse| reponse.code == Some(0))
        .and_then(|reponse| version_nvidia(&reponse.sortie));
    match carte {
        Some(_) => Materiel::Possible,
        None => Materiel::Impossible(Code::CreationLocaleSansNvidia),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn nvidia(sortie: Option<&'static str>) -> InterrogerNvidia {
        Arc::new(move || {
            Box::pin(async move {
                sortie.map(|sortie| Reponse {
                    code: Some(0),
                    sortie: sortie.into(),
                })
            })
        })
    }

    #[tokio::test]
    async fn un_mac_une_machine_sans_nvidia_ou_sans_x64_ne_creent_pas_ici() {
        let carte = nvidia(Some("NVIDIA GeForce RTX 4070 SUPER, 610.88, 12282\n"));
        let systeme = |os, x64| Systeme { os, x64 };
        assert_eq!(
            materiel(systeme(Os::Mac, false), &carte).await,
            Materiel::Impossible(Code::CreationLocaleMac)
        );
        assert_eq!(
            materiel(systeme(Os::Linux, false), &carte).await,
            Materiel::Impossible(Code::CreationLocaleProcesseur)
        );
        assert_eq!(materiel(systeme(Os::Windows, true), &carte).await, Materiel::Possible);
        assert_eq!(
            materiel(systeme(Os::Windows, true), &nvidia(None)).await,
            Materiel::Impossible(Code::CreationLocaleSansNvidia)
        );
        assert_eq!(
            materiel(systeme(Os::Linux, true), &nvidia(Some(""))).await,
            Materiel::Impossible(Code::CreationLocaleSansNvidia)
        );
    }
}
