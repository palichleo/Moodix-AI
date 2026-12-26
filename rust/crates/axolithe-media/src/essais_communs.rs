//! Ce que les essais partagent : un FFmpeg (celui du système, ou `AXOLITHE_FFMPEG_DOSSIER` : un dossier où
//! `installation` l'a mis), et de petits vrais fichiers faits par lui.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use axolithe_core::Annulation;

use crate::ffmpeg::{self, Ffmpeg, Lancement, args, debut, fichier};

/// Le FFmpeg des essais, ou rien : l'essai le dit et se passe de lui.
pub async fn ffmpeg_d_essai(essai: &str) -> Option<Ffmpeg> {
    let dossier =
        std::env::var_os("AXOLITHE_FFMPEG_DOSSIER").map_or_else(|| PathBuf::from("/nulle-part"), PathBuf::from);
    let trouve = Ffmpeg::trouver(&dossier).await;
    if trouve.is_none() {
        eprintln!("{essai} : pas de FFmpeg qui convienne sur cette machine, essai passé sans lui");
    }
    // Les essais encodent au processeur : la carte n'est essayée que par l'essai de l'encodeur.
    trouve.map(|trouve| trouve.avec_encodeur(ffmpeg::Encodeur::Libx264))
}

/// Un petit vrai fichier fait par FFmpeg : `sources` (lavfi), puis `extra`, écrit dans `cible`.
pub async fn lavfi(ffmpeg: &Ffmpeg, cible: &Path, sources: &[&str], extra: &[&str]) -> PathBuf {
    let mut tout = debut();
    for source in sources {
        tout.extend(args(["-f", "lavfi", "-i", source]));
    }
    tout.extend(args(extra));
    tout.push(fichier(cible));
    ffmpeg::lancer(&ffmpeg.ffmpeg, &tout, Lancement::default(), &Annulation::new(), |_| {})
        .await
        .unwrap();
    cible.to_path_buf()
}

/// Les images d'une vidéo, en RVB de `largeur` × `hauteur`.
pub async fn images_rvb(ffmpeg: &Ffmpeg, video: &Path, largeur: usize, hauteur: usize) -> Vec<Vec<u8>> {
    let mut tout: Vec<OsString> = debut();
    tout.push("-i".into());
    tout.push(fichier(video));
    tout.extend(args(["-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]));
    let octets = ffmpeg::lancer(&ffmpeg.ffmpeg, &tout, Lancement::default(), &Annulation::new(), |_| {})
        .await
        .unwrap();
    octets.chunks(largeur * hauteur * 3).map(<[u8]>::to_vec).collect()
}

/// La couleur d'un point d'une image RVB.
pub fn point(image: &[u8], largeur: usize, x: usize, y: usize) -> [i32; 3] {
    let a = (y * largeur + x) * 3;
    [i32::from(image[a]), i32::from(image[a + 1]), i32::from(image[a + 2])]
}

/// Le son d'un fichier, en mono à `frequence` Hz, en flottants.
pub async fn son_mono(ffmpeg: &Ffmpeg, chemin: &Path, frequence: u32) -> Vec<f32> {
    let mut tout: Vec<OsString> = debut();
    tout.push("-i".into());
    tout.push(fichier(chemin));
    let frequence = frequence.to_string();
    tout.extend(args([
        "-vn",
        "-ac",
        "1",
        "-ar",
        frequence.as_str(),
        "-f",
        "f32le",
        "pipe:1",
    ]));
    let octets = ffmpeg::lancer(&ffmpeg.ffmpeg, &tout, Lancement::default(), &Annulation::new(), |_| {})
        .await
        .unwrap();
    octets
        .as_chunks::<4>()
        .0
        .iter()
        .map(|morceau| f32::from_le_bytes(*morceau))
        .collect()
}

/// La force d'un son entre deux instants (racine de la moyenne des carrés).
pub fn force(echantillons: &[f32], frequence: u32, de: f64, a: f64) -> f64 {
    let debut = (de * f64::from(frequence)) as usize;
    let fin = ((a * f64::from(frequence)) as usize).min(echantillons.len());
    let morceau = &echantillons[debut.min(fin)..fin];
    if morceau.is_empty() {
        return 0.0;
    }
    (morceau.iter().map(|valeur| f64::from(*valeur).powi(2)).sum::<f64>() / morceau.len() as f64).sqrt()
}
