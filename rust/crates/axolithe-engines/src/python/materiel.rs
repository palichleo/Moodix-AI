//! Ce qui permet ou non de créer des images et des vidéos sur cette machine : le moteur demande une carte NVIDIA
//! (rust/PLAN.md, « Ce qui marchera sur chaque machine »). Sur un Mac, sans carte NVIDIA ou sans processeur x64,
//! l'état le dit, avec pourquoi, et rien n'est installé.

use std::sync::Arc;

use axolithe_core::Code;
use axolithe_machine::cartes::{CAPACITE_GENERATION, CUDA_GENERATION};
use axolithe_machine::detection::{self, CarteVue};
use axolithe_machine::direct::programme_present;
use futures_util::future::BoxFuture;

use super::environnement::{Os, Systeme};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Materiel {
    Possible,
    /// Pas ici : la raison, dite à l'utilisateur.
    Impossible(Code),
}

/// Les cartes que `nvidia-smi` dit, aucune sans lui ; rien quand il n'a pas répondu à temps.
pub type InterrogerNvidia = Arc<dyn Fn() -> BoxFuture<'static, Option<Vec<CarteVue>>> + Send + Sync>;

/// `nvidia-smi`, pour de vrai.
pub fn nvidia_smi() -> InterrogerNvidia {
    Arc::new(|| {
        Box::pin(async {
            match detection::cartes_nvidia(&detection::Reel).await {
                None if !programme_present("nvidia-smi") => Some(Vec::new()),
                lues => lues,
            }
        })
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

/// Ce que les cartes NVIDIA permettent : le PyTorch du moteur demande une génération, et un pilote qui prend son CUDA. Dit
/// d'avance, sinon des gigaoctets se téléchargent pour rien. Ce qui n'est pas connu ne refuse rien.
fn selon_les_cartes(cartes: &[CarteVue]) -> Materiel {
    if cartes.is_empty() {
        return Materiel::Impossible(Code::CreationLocaleSansNvidia);
    }
    let mut capables = cartes
        .iter()
        .filter(|carte| {
            carte
                .compute_cap
                .flatten()
                .is_none_or(|capacite| capacite >= CAPACITE_GENERATION)
        })
        .peekable();
    if capables.peek().is_none() {
        return Materiel::Impossible(Code::CreationLocaleCarteAncienne);
    }
    if capables.all(|carte| carte.cuda.flatten().is_some_and(|[majeur, _]| majeur < CUDA_GENERATION)) {
        return Materiel::Impossible(Code::CreationLocalePiloteAncien);
    }
    Materiel::Possible
}

/// Le matériel de cette machine : le système, puis les cartes NVIDIA que `nvidia-smi` voit ; rien quand il n'a pas
/// répondu à temps : à redemander.
pub async fn materiel(systeme: Systeme, nvidia: &InterrogerNvidia) -> Option<Materiel> {
    if let Some(dit) = selon_le_systeme(systeme) {
        return Some(dit);
    }
    Some(selon_les_cartes(&nvidia().await?))
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_machine::detection::Fabricant;

    fn carte(nom: &str, capacite: Option<f64>, cuda: Option<[u32; 2]>) -> CarteVue {
        CarteVue {
            vendor: Fabricant::Nvidia,
            name: nom.into(),
            compute_cap: Some(capacite),
            cuda: Some(cuda),
        }
    }

    fn nvidia(cartes: Option<Vec<CarteVue>>) -> InterrogerNvidia {
        Arc::new(move || {
            let cartes = cartes.clone();
            Box::pin(async move { cartes })
        })
    }

    const WINDOWS: Systeme = Systeme {
        os: Os::Windows,
        x64: true,
    };

    #[tokio::test]
    async fn un_mac_une_machine_sans_nvidia_ou_sans_x64_ne_creent_pas_ici() {
        let une = nvidia(Some(vec![carte("RTX 4070 SUPER", Some(8.9), Some([13, 3]))]));
        let systeme = |os, x64| Systeme { os, x64 };
        assert_eq!(
            materiel(systeme(Os::Mac, false), &une).await,
            Some(Materiel::Impossible(Code::CreationLocaleMac))
        );
        assert_eq!(
            materiel(systeme(Os::Linux, false), &une).await,
            Some(Materiel::Impossible(Code::CreationLocaleProcesseur))
        );
        assert_eq!(materiel(WINDOWS, &une).await, Some(Materiel::Possible));
        assert_eq!(
            materiel(WINDOWS, &nvidia(Some(Vec::new()))).await,
            Some(Materiel::Impossible(Code::CreationLocaleSansNvidia))
        );
        // Pas de réponse à temps : rien n'est su, ni « aucune carte ».
        assert_eq!(materiel(WINDOWS, &nvidia(None)).await, None);
    }

    /// Une GTX 10, ou un pilote d'avant CUDA 13 : PyTorch ne peut pas s'en servir. Dit avant de télécharger des gigaoctets.
    #[tokio::test]
    async fn une_carte_ou_un_pilote_trop_anciens_le_disent_avant_tout_telechargement() {
        let avec = async |cartes| materiel(WINDOWS, &nvidia(Some(cartes))).await.unwrap();
        let gtx_1080 = || carte("GTX 1080", Some(6.1), Some([13, 0]));
        let vieux_pilote = || carte("RTX 3060", Some(8.6), Some([12, 7]));
        assert_eq!(
            avec(vec![gtx_1080()]).await,
            Materiel::Impossible(Code::CreationLocaleCarteAncienne)
        );
        assert_eq!(
            avec(vec![vieux_pilote()]).await,
            Materiel::Impossible(Code::CreationLocalePiloteAncien)
        );
        // Un pilote qui ne dit même pas la génération de sa carte.
        assert_eq!(
            avec(vec![carte("RTX 2060", None, Some([11, 1]))]).await,
            Materiel::Impossible(Code::CreationLocalePiloteAncien)
        );
        // Une seule carte qui peut suffit ; ce qui n'est pas dit ne refuse rien ; la plus petite de ces générations peut.
        assert_eq!(
            avec(vec![gtx_1080(), carte("RTX 3060", Some(8.6), Some([13, 0]))]).await,
            Materiel::Possible
        );
        assert_eq!(avec(vec![carte("RTX 3060", None, None)]).await, Materiel::Possible);
        assert_eq!(
            avec(vec![carte("GTX 1650", Some(7.5), Some([13, 0]))]).await,
            Materiel::Possible
        );
    }

    #[test]
    fn le_cuda_exige_est_celui_du_moteur_livre() {
        let projet = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/pyproject.toml");
        let texte = std::fs::read_to_string(projet).unwrap();
        assert!(texte.contains(&format!("download.pytorch.org/whl/cu{CUDA_GENERATION}")));
    }
}
