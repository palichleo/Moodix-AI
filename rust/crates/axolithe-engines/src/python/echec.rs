//! Ce qu'un échec du moteur veut dire pour l'utilisateur, dans ses mots (lib/generation-failure.mjs). Le moteur le
//! dit dans les mots de ses bibliothèques (« CUDA driver error: device not ready … Failed to create GPU mapping »),
//! qui ne disent pas quoi faire ; ses mots à lui restent dans son journal.

use axolithe_core::{Code, Probleme};

/// Ce qu'on demandait au moteur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Media {
    Image,
    Video,
    Son,
}

/// La création qui a échoué : son média, sa taille, sa longueur (images et images par seconde), et pour une suite
/// les images qu'elle partage avec son clip.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Travail {
    pub media: Media,
    pub largeur: Option<f64>,
    pub hauteur: Option<f64>,
    pub images: Option<f64>,
    pub ips: Option<f64>,
    pub recouvrement: f64,
    /// Elle prolonge un clip, dont elle garde la taille.
    pub suite: bool,
}

impl Default for Travail {
    fn default() -> Self {
        Travail {
            media: Media::Image,
            largeur: None,
            hauteur: None,
            images: None,
            ips: None,
            recouvrement: 0.0,
            suite: false,
        }
    }
}

/// La carte n'a plus de place : PyTorch refuse une allocation, le pilote ne peut plus rien prêter, ou l'allocateur
/// de PyTorch renonce à la mémoire que le système prête (une assertion de `CUDACachingAllocator`).
fn carte_pleine(message: &str) -> bool {
    let bas = message.to_lowercase();
    const MOTS: [&str; 6] = [
        "cuda out of memory",
        "outofmemoryerror",
        "cuda error: out of memory",
        "failed to create gpu mapping",
        "cuda driver error: device not ready",
        "cudaerrormemoryallocation",
    ];
    if MOTS.iter().any(|mot| bas.contains(mot)) {
        return true;
    }
    // « INTERNAL ASSERT FAILED at "…CUDACachingAllocator.cpp" », sur la même ligne.
    let mut reste = bas.as_str();
    while let Some(debut) = reste.find("internal assert failed at") {
        let apres = &reste[debut..];
        let ligne = apres.split('\n').next().unwrap_or_default();
        if ligne.contains("cudacachingallocator") {
            return true;
        }
        reste = &apres["internal assert failed at".len()..];
    }
    false
}

/// Cet échec dit-il que la carte est trop petite pour cette création ? Elle est pleine, ou le moteur l'a refusée d'avance
/// (runner/models/pool.py, `require` ; « … ne peut pas faire cette vidéo sur cette carte graphique »).
pub fn carte_trop_petite(message: &str) -> bool {
    carte_pleine(message)
        || (message.contains("demande environ") && message.contains("de mémoire vidéo libre"))
        || message.contains("sur cette carte graphique (")
}

/// Un nombre comme JavaScript l'écrit, la virgule française en plus : 5 → « 5 », 2.5 → « 2,5 ».
fn nombre(valeur: f64) -> String {
    if valeur.fract() == 0.0 && valeur.abs() < 1e15 {
        format!("{}", valeur as i64)
    } else {
        valeur.to_string().replace('.', ",")
    }
}

/// L'échec dit à l'utilisateur : la carte pleine dans ses mots, avec ce qui était demandé et quoi faire ; tout
/// autre échec tel que le moteur l'a dit.
pub fn expliquer(message: &str, travail: &Travail) -> Probleme {
    let dit = message.trim();
    if !carte_pleine(dit) {
        return Probleme::new(Code::PythonDit).avec("message", dit);
    }
    let taille = match (travail.largeur, travail.hauteur) {
        (Some(largeur), Some(hauteur)) if largeur > 0.0 && hauteur > 0.0 => {
            format!("{} × {}", nombre(largeur), nombre(hauteur))
        }
        _ => String::new(),
    };
    let longueur = match (travail.media, travail.images, travail.ips) {
        (Media::Video, Some(images), Some(ips)) if images > 0.0 && ips > 0.0 => {
            let partagees = if travail.suite { travail.recouvrement } else { 0.0 };
            let secondes = (images - partagees).max(0.0) / ips;
            format!("{} s", nombre((secondes * 10.0).round() / 10.0))
        }
        _ => String::new(),
    };
    let demande = [taille, longueur]
        .into_iter()
        .filter(|morceau| !morceau.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    let demande = if demande.is_empty() {
        demande
    } else {
        format!(" ({demande})")
    };
    if travail.suite {
        return Probleme::new(Code::CarteSansMemoireSuite).avec("demande", demande);
    }
    let quoi = match travail.media {
        Media::Image => "cette image",
        Media::Video => "cette vidéo",
        Media::Son => "ce son",
    };
    let ou_duree = match travail.media {
        Media::Video => " ou une durée",
        Media::Image | Media::Son => "",
    };
    Probleme::new(Code::CarteSansMemoire)
        .avec("quoi", quoi)
        .avec("demande", demande)
        .avec("ou_duree", ou_duree)
}

#[cfg(test)]
mod essais {
    use super::*;

    const PILOTE: &str = "CUDA driver error: device not ready\nThe CUDA driver logged these messages, which may provide useful details:\nFailed to create GPU mapping\n";
    const TORCH: &str = "CUDA out of memory. Tried to allocate 306.00 MiB. GPU 0 has a total capacity of 11.99 GiB of which 907.73 MiB is free.";

    fn video(largeur: f64, hauteur: f64, images: f64, ips: f64) -> Travail {
        Travail {
            media: Media::Video,
            largeur: Some(largeur),
            hauteur: Some(hauteur),
            images: Some(images),
            ips: Some(ips),
            ..Travail::default()
        }
    }

    #[test]
    fn la_carte_pleine_est_dite_dans_les_mots_de_l_utilisateur() {
        let clip = Travail {
            recouvrement: 9.0,
            suite: true,
            ..video(1152.0, 2048.0, 129.0, 24.0)
        };
        for dit in [PILOTE, TORCH, "torch.OutOfMemoryError: CUDA out of memory."] {
            let texte = expliquer(dit, &clip).texte();
            assert!(texte.starts_with(
                "La carte graphique n’a pas assez de mémoire pour prolonger cette vidéo à sa taille (1152 × 2048, 5 s)."
            ));
            assert!(texte.contains("Une suite garde la taille de la vidéo de départ"));
            for mot in ["CUDA", "GPU mapping", "MiB", "driver"] {
                assert!(!texte.contains(mot));
            }
        }
        assert_eq!(
            expliquer(TORCH, &video(768.0, 448.0, 121.0, 24.0)).texte(),
            "La carte graphique n’a pas assez de mémoire pour cette vidéo (768 × 448, 5 s). Choisissez une taille ou une durée plus petite, ou fermez les programmes qui se servent de la carte."
        );
        let image = Travail {
            largeur: Some(2048.0),
            hauteur: Some(2048.0),
            ..Travail::default()
        };
        assert_eq!(
            expliquer(PILOTE, &image).texte(),
            "La carte graphique n’a pas assez de mémoire pour cette image (2048 × 2048). Choisissez une taille plus petite, ou fermez les programmes qui se servent de la carte."
        );
        assert!(expliquer(TORCH, &Travail::default()).texte().starts_with(
            "La carte graphique n’a pas assez de mémoire pour cette image. Choisissez une taille plus petite"
        ));
        let court = Travail {
            media: Media::Video,
            images: Some(61.0),
            ips: Some(24.5),
            ..Travail::default()
        };
        assert!(expliquer(TORCH, &court).texte().contains("cette vidéo (2,5 s)"));
    }

    #[test]
    fn l_allocateur_de_pytorch_qui_renonce_est_la_carte_pleine() {
        let assertion = "!handles_.at(i) INTERNAL ASSERT FAILED at \"C:\\actions-runner\\_work\\pytorch\\pytorch\\c10\\cuda\\CUDACachingAllocator.cpp\":487, please report a bug to PyTorch. ";
        let image = Travail {
            largeur: Some(6144.0),
            hauteur: Some(6144.0),
            ..Travail::default()
        };
        assert_eq!(
            expliquer(assertion, &image).texte(),
            "La carte graphique n’a pas assez de mémoire pour cette image (6144 × 6144). Choisissez une taille plus petite, ou fermez les programmes qui se servent de la carte."
        );
        let autre = "x.dim() == 2 INTERNAL ASSERT FAILED at \"aten/src/ATen/native/LinearAlgebra.cpp\":12, please report a bug to PyTorch.";
        assert_eq!(expliquer(autre, &image).texte(), autre);
    }

    #[test]
    fn un_echec_inconnu_est_rendu_tel_que_dit() {
        let video = video(768.0, 448.0, 0.0, 0.0);
        for dit in [
            "Le workflow a été modifié avant son exécution.",
            "Decoded video dimensions do not match the approved job",
            "Audio mux failed: ffmpeg",
            "",
        ] {
            assert_eq!(expliquer(dit, &video).texte(), dit);
        }
        assert_eq!(
            expliquer("  Fichier absent.  ", &Travail::default()).texte(),
            "Fichier absent."
        );
    }
}
