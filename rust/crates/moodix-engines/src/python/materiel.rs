//! Ce qui permet ou non de créer des images et des vidéos sur cette machine : le moteur demande une carte NVIDIA
//! (rust/PLAN.md, « Ce qui marchera sur chaque machine »). Sur un Mac, sans carte NVIDIA ou sans processeur x64,
//! l'état le dit, avec pourquoi, et rien n'est installé.

use moodix_core::Code;

use super::composants::{Interroger, question_nvidia, version_nvidia};
use super::environnement::{Os, Systeme};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Materiel {
    Possible,
    /// Pas ici : la raison, dite à l'utilisateur.
    Impossible(Code),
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
pub async fn materiel(systeme: Systeme, interroger: &Interroger) -> Materiel {
    if let Some(dit) = selon_le_systeme(systeme) {
        return dit;
    }
    let carte = interroger(question_nvidia())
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
    use crate::python::composants::Reponse;
    use futures_util::FutureExt;
    use std::sync::Arc;

    fn interroger(sortie: Option<&'static str>) -> Interroger {
        Arc::new(move |_| {
            async move {
                sortie.map(|sortie| Reponse {
                    code: Some(0),
                    sortie: sortie.into(),
                })
            }
            .boxed()
        })
    }

    #[tokio::test]
    async fn un_mac_une_machine_sans_nvidia_ou_sans_x64_ne_creent_pas_ici() {
        let nvidia = interroger(Some("NVIDIA GeForce RTX 4070 SUPER, 610.88, 12282\n"));
        let systeme = |os, x64| Systeme { os, x64 };
        assert_eq!(
            materiel(systeme(Os::Mac, false), &nvidia).await,
            Materiel::Impossible(Code::CreationLocaleMac)
        );
        assert_eq!(
            materiel(systeme(Os::Linux, false), &nvidia).await,
            Materiel::Impossible(Code::CreationLocaleProcesseur)
        );
        assert_eq!(materiel(systeme(Os::Windows, true), &nvidia).await, Materiel::Possible);
        assert_eq!(
            materiel(systeme(Os::Windows, true), &interroger(None)).await,
            Materiel::Impossible(Code::CreationLocaleSansNvidia)
        );
        assert_eq!(
            materiel(systeme(Os::Linux, true), &interroger(Some(""))).await,
            Materiel::Impossible(Code::CreationLocaleSansNvidia)
        );
    }
}
