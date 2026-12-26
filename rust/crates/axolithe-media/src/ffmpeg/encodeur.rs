//! L'encodeur H.264 des films : celui de la carte graphique s'il marche vraiment, sinon libx264.
//!
//! Être dans la liste de FFmpeg ne dit rien (un FFmpeg pour Windows annonce NVENC, AMF et QSV sur toute machine) :
//! chacun est essayé pour de vrai, une image encodée dans un fichier, en quelques secondes au plus. Le premier qui
//! écrit son fichier est pris. Un film qu'il refuse quand même (une taille qu'il ne prend pas) est refait par
//! libx264 (`assemblage`).

use std::ffi::OsString;
use std::path::Path;
use std::time::Duration;

use axolithe_core::Annulation;

use super::{Ffmpeg, Lancement, args, debut, fichier, lancer};

/// Un encodeur H.264, et la qualité demandée : celle de libx264 à CRF 18, comme les films d'avant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encodeur {
    /// Le processeur : ce que faisait le moteur Python (runner/video/montage.py).
    Libx264,
    /// NVIDIA (Windows et Linux).
    Nvenc,
    /// AMD (Windows).
    Amf,
    /// Intel (Windows et Linux).
    Qsv,
    /// Mac.
    VideoToolbox,
}

impl Encodeur {
    pub fn nom(self) -> &'static str {
        match self {
            Encodeur::Libx264 => "libx264",
            Encodeur::Nvenc => "h264_nvenc",
            Encodeur::Amf => "h264_amf",
            Encodeur::Qsv => "h264_qsv",
            Encodeur::VideoToolbox => "h264_videotoolbox",
        }
    }

    /// Ses arguments, l'image en 4:2:0 comme tout lecteur la lit.
    pub fn arguments(self) -> Vec<OsString> {
        let propres: &[&str] = match self {
            Encodeur::Libx264 => &["-c:v", "libx264", "-crf", "18"],
            // Qualité constante voisine de CRF 18 (mesurée : voir PORTAGE.md, la comparaison des films).
            Encodeur::Nvenc => &[
                "-c:v",
                "h264_nvenc",
                "-preset",
                "p5",
                "-rc",
                "vbr",
                "-cq",
                "19",
                "-b:v",
                "0",
            ],
            Encodeur::Amf => &[
                "-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20",
            ],
            Encodeur::Qsv => &["-c:v", "h264_qsv", "-global_quality", "19"],
            Encodeur::VideoToolbox => &["-c:v", "h264_videotoolbox", "-q:v", "65"],
        };
        let mut arguments = args(propres);
        arguments.extend(args(["-pix_fmt", "yuv420p"]));
        arguments
    }

    /// Ceux des cartes, essayés dans cet ordre sur ce système.
    fn des_cartes() -> &'static [Encodeur] {
        if cfg!(target_os = "macos") {
            &[Encodeur::VideoToolbox]
        } else if cfg!(windows) {
            &[Encodeur::Nvenc, Encodeur::Amf, Encodeur::Qsv]
        } else {
            &[Encodeur::Nvenc, Encodeur::Qsv]
        }
    }
}

/// Une création tient une carte (la file le dit) : un film s'écrit alors par libx264, sans toucher à la carte ni à sa
/// mémoire (l'ancien serveur encodait toujours au processeur, `CUDA_VISIBLE_DEVICES=-1`). Une création cloud ne tient
/// aucune carte.
pub fn carte_prise(file: &axolithe_core::file::File) -> bool {
    file.vue().iter().any(|vue| {
        vue.genre == axolithe_core::file::Genre::Creation
            && vue
                .lieux
                .iter()
                .any(|lieu| matches!(lieu, axolithe_core::file::Lieu::Carte(_)))
    })
}

/// Le temps laissé à l'essai d'un encodeur : quelques secondes de carte au plus.
const ESSAI: Duration = Duration::from_secs(8);

/// Essaie pour de vrai `encodeur` : une image de 256 × 256 encodée dans un fichier de `travail`. Vrai s'il l'a écrite.
pub async fn essayer(ffmpeg: &Ffmpeg, encodeur: Encodeur, travail: &Path) -> bool {
    if std::fs::create_dir_all(travail).is_err() {
        return false;
    }
    let essai = travail.join(format!(
        "essai-{}-{}.mp4",
        encodeur.nom(),
        uuid::Uuid::new_v4().simple()
    ));
    let mut arguments = debut();
    arguments.extend(args([
        "-f",
        "lavfi",
        "-i",
        "color=c=gray:s=256x256:r=24",
        "-frames:v",
        "1",
    ]));
    arguments.extend(encodeur.arguments());
    arguments.extend(args(["-f", "mp4"]));
    arguments.push(fichier(&essai));
    let lancement = Lancement {
        delai: Some(ESSAI),
        ..Lancement::default()
    };
    let fait = lancer(&ffmpeg.ffmpeg, &arguments, lancement, &Annulation::new(), |_| {}).await;
    let ecrit = std::fs::metadata(&essai).is_ok_and(|infos| infos.len() > 0);
    let _ = std::fs::remove_file(&essai);
    match fait {
        Ok(_) if ecrit => true,
        Ok(_) => false,
        Err(echec) => {
            tracing::debug!("encodeur {} écarté : {echec:?}", encodeur.nom());
            false
        }
    }
}

/// Le premier encodeur des cartes que ce FFmpeg connaît et qui marche ; sinon libx264.
pub(super) async fn choisir(ffmpeg: &Ffmpeg, travail: &Path, connus: &[String]) -> Encodeur {
    for encodeur in Encodeur::des_cartes() {
        if connus.iter().any(|connu| connu == encodeur.nom()) && essayer(ffmpeg, *encodeur, travail).await {
            tracing::info!("films encodés par {}", encodeur.nom());
            return *encodeur;
        }
    }
    tracing::info!("films encodés par libx264 (aucun encodeur de carte ne marche)");
    Encodeur::Libx264
}

#[cfg(test)]
mod essais {
    use axolithe_core::file::{Acces, Demande, File, Genre, Lieu, Politique};

    use super::carte_prise;

    #[tokio::test]
    async fn une_creation_sur_la_carte_la_prend_pas_une_creation_cloud() {
        let file = File::new();
        assert!(!carte_prise(&file));
        let cloud = file
            .prendre(
                Demande::new(Genre::Creation, &[(Lieu::MoteurCreation, Acces::Seul)], true),
                Politique::SiLibre,
            )
            .await
            .unwrap();
        assert!(!carte_prise(&file), "une création cloud ne tient aucune carte");
        drop(cloud);
        let locale = file
            .prendre(
                Demande::new(
                    Genre::Creation,
                    &[(Lieu::Carte(0), Acces::Seul), (Lieu::MoteurCreation, Acces::Seul)],
                    true,
                ),
                Politique::SiLibre,
            )
            .await
            .unwrap();
        assert!(carte_prise(&file));
        drop(locale);
        assert!(!carte_prise(&file));
    }
}
