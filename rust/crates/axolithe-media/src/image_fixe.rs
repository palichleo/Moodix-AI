//! La première ou la dernière image d'une vidéo, à la taille de la vidéo (lib/video-still.mjs et
//! runner/video/still.py, que FFmpeg remplace). Un clip qui part de là où un autre finit prend cette image pour la
//! première de la sienne : l'image exacte, jamais une copie réduite ni une image « près de la fin ».
//!
//! Rend l'image en PNG (`octets`, `largeur`, `hauteur`) et une petite copie JPEG (`apercu`, une adresse `data:`, ce
//! qu'une référence garde pour le modèle et la page), son plus grand côté à 1024 pixels au plus.

use std::fs;
use std::path::Path;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};

use crate::ffmpeg::{self, Echec, Ffmpeg, Lancement, args, debut, fichier};

pub const VIDEOS: &[&str] = &["mp4", "webm", "mov", "mkv"];
/// Combien de secondes avant la fin la lecture commence, plus loin quand rien n'en sort : la durée qu'un fichier
/// déclare peut être un peu plus longue que ses images.
const RECULS: &[f64] = &[2.0, 8.0, 32.0];
const DELAI: Duration = Duration::from_secs(60);
/// Le plus grand côté de la copie.
pub const APERCU: u32 = 1024;

/// Laquelle des deux.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Laquelle {
    Premiere,
    Derniere,
}

impl Laquelle {
    /// `first` ou `last`, comme les outils et la page la nomment.
    pub fn depuis_nom(nom: &str) -> Option<Laquelle> {
        match nom {
            "first" => Some(Laquelle::Premiere),
            "last" => Some(Laquelle::Derniere),
            _ => None,
        }
    }

    /// Les mots qui la nomment (`STILLS`).
    pub fn mots(self) -> &'static str {
        match self {
            Laquelle::Premiere => "Première image",
            Laquelle::Derniere => "Dernière image",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ImageFixe {
    pub octets: Vec<u8>,
    pub largeur: u32,
    pub hauteur: u32,
    pub apercu: String,
}

/// La taille d'un PNG, lue dans son en-tête.
pub fn taille_png(octets: &[u8]) -> Option<(u32, u32)> {
    if octets.len() < 24 || octets[..8] != [137, 80, 78, 71, 13, 10, 26, 10] || &octets[12..16] != b"IHDR" {
        return None;
    }
    let lire = |a: usize| u32::from_be_bytes([octets[a], octets[a + 1], octets[a + 2], octets[a + 3]]);
    Some((lire(16), lire(20))).filter(|(largeur, hauteur)| *largeur > 0 && *hauteur > 0)
}

fn refus(raison: &str) -> Probleme {
    Probleme::new(Code::VideoIllisible).avec("raison", raison)
}

fn pourquoi(echec: Echec) -> Probleme {
    match echec {
        Echec::Erreur(raison) => {
            tracing::info!("image d'une vidéo illisible : {raison}");
            refus("La vidéo n’a pas pu être lue.")
        }
        autre @ (Echec::Annule | Echec::Delai | Echec::DisquePlein(_) | Echec::Lancement(_)) => {
            autre.probleme(Code::VideoIllisible)
        }
    }
}

/// Écrit dans `sortie` (PNG) l'image demandée, depuis `recul` secondes avant la fin (ou depuis le début).
async fn ecrire(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    laquelle: Laquelle,
    recul: Option<f64>,
    sortie: &Path,
    annulation: &Annulation,
) -> Result<(), Echec> {
    let mut arguments = debut();
    if let Some(recul) = recul {
        arguments.extend(args(["-sseof", &format!("-{recul}")]));
    }
    arguments.push("-i".into());
    arguments.push(fichier(chemin));
    arguments.extend(args([
        "-map", "0:v:0", "-pix_fmt", "rgb24", "-f", "image2", "-c:v", "png",
    ]));
    match laquelle {
        Laquelle::Premiere => arguments.extend(args(["-frames:v", "1"])),
        // Chaque image remplace la précédente : reste la dernière.
        Laquelle::Derniere => arguments.extend(args(["-update", "1"])),
    }
    arguments.push(fichier(sortie));
    let lancement = Lancement {
        delai: Some(DELAI),
        ..Lancement::default()
    };
    ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement, annulation, |_| {})
        .await
        .map(|_| ())
}

/// La première ou la dernière image de la vidéo `chemin`. `travail` : un dossier de l'application où ses fichiers
/// passent, puis partent.
pub async fn image_de(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    laquelle: Laquelle,
    travail: &Path,
    annulation: &Annulation,
) -> Result<ImageFixe, Probleme> {
    let genre = chemin
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !VIDEOS.contains(&genre.as_str()) || !chemin.is_file() {
        return Err(refus("Ce fichier n’est pas une vidéo lisible."));
    }
    let dossier = travail.join(format!("image-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let fait = async {
        let sonde = crate::sonde::sonder(ffmpeg, chemin, annulation)
            .await
            .map_err(pourquoi)?;
        let Some(video) = sonde.video else {
            return Err(refus("Ce fichier ne contient pas de vidéo."));
        };
        let image = dossier.join("image.png");
        let duree = video.duree.or(sonde.duree).unwrap_or(0.0);
        let essais: Vec<Option<f64>> = match laquelle {
            Laquelle::Premiere => vec![None],
            Laquelle::Derniere => RECULS
                .iter()
                .take_while(|recul| duree - **recul > 0.0)
                .map(|recul| Some(*recul))
                // Un clip court, une durée inconnue ou un fichier où l'on ne peut pas se placer : depuis le début.
                .chain([None])
                .collect(),
        };
        let mut derniere_erreur = None;
        for recul in essais {
            let _ = fs::remove_file(&image);
            match ecrire(ffmpeg, chemin, laquelle, recul, &image, annulation).await {
                Ok(()) if image.is_file() => break,
                Ok(()) => {}
                Err(echec @ (Echec::Annule | Echec::Delai)) => return Err(pourquoi(echec)),
                Err(echec) => derniere_erreur = Some(echec),
            }
        }
        if !image.is_file() {
            return Err(
                derniere_erreur.map_or_else(|| refus("Cette vidéo ne contient aucune image lisible."), pourquoi)
            );
        }
        let octets = fs::read(&image).map_err(Probleme::interne)?;
        let (largeur, hauteur) = taille_png(&octets).ok_or_else(|| refus("L’image extraite est illisible."))?;
        let apercu = dossier.join("apercu.jpg");
        let mut arguments = debut();
        arguments.push("-i".into());
        arguments.push(fichier(&image));
        let mesure =
            format!("scale='min({APERCU},iw)':'min({APERCU},ih)':force_original_aspect_ratio=decrease:flags=lanczos");
        arguments.extend(args([
            "-vf",
            mesure.as_str(),
            "-q:v",
            "2",
            "-frames:v",
            "1",
            "-f",
            "image2",
            "-c:v",
            "mjpeg",
        ]));
        arguments.push(fichier(&apercu));
        let lancement = Lancement {
            delai: Some(DELAI),
            ..Lancement::default()
        };
        ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement, annulation, |_| {})
            .await
            .map_err(pourquoi)?;
        let petite = fs::read(&apercu).map_err(Probleme::interne)?;
        Ok(ImageFixe {
            octets,
            largeur,
            hauteur,
            apercu: format!("data:image/jpeg;base64,{}", base64(&petite)),
        })
    }
    .await;
    let _ = fs::remove_dir_all(&dossier);
    fait
}

/// Le base64 ordinaire (RFC 4648), avec son remplissage.
pub fn base64(octets: &[u8]) -> String {
    const LETTRES: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut texte = String::with_capacity(octets.len().div_ceil(3) * 4);
    for groupe in octets.chunks(3) {
        let a = u32::from(groupe[0]);
        let b = groupe.get(1).map_or(0, |b| u32::from(*b));
        let c = groupe.get(2).map_or(0, |c| u32::from(*c));
        let tout = (a << 16) | (b << 8) | c;
        texte.push(char::from(LETTRES[(tout >> 18) as usize & 63]));
        texte.push(char::from(LETTRES[(tout >> 12) as usize & 63]));
        texte.push(if groupe.len() > 1 {
            char::from(LETTRES[(tout >> 6) as usize & 63])
        } else {
            '='
        });
        texte.push(if groupe.len() > 2 {
            char::from(LETTRES[tout as usize & 63])
        } else {
            '='
        });
    }
    texte
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::essais_communs::{ffmpeg_d_essai, images_rvb, lavfi, point};

    #[test]
    fn le_base64_et_la_taille_d_un_png() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(taille_png(b"pas une image du tout, vraiment"), None);
        assert_eq!(Laquelle::depuis_nom("last"), Some(Laquelle::Derniere));
        assert_eq!(Laquelle::depuis_nom("milieu"), None);
    }

    /// Une vidéo dont l'image N a la lumière 16 + 4N : la première et la dernière se reconnaissent.
    async fn comptee(ffmpeg: &Ffmpeg, dossier: &Path, images: u32) -> std::path::PathBuf {
        let nom = format!("clip compté {images}.mp4");
        let images = images.to_string();
        lavfi(
            ffmpeg,
            &dossier.join(nom),
            &["nullsrc=size=96x64:rate=24,geq=lum=16+4*mod(N\\,50):cb=128:cr=128"],
            &[
                "-frames:v",
                images.as_str(),
                "-c:v",
                "libx264",
                "-qp",
                "0",
                "-pix_fmt",
                "yuv420p",
            ],
        )
        .await
    }

    #[tokio::test]
    async fn la_premiere_et_la_derniere_image_sont_celles_de_la_video() {
        let Some(ffmpeg) = ffmpeg_d_essai("les images d'une vidéo").await else {
            return;
        };
        let dossier = tempfile::tempdir().unwrap();
        let clip = comptee(&ffmpeg, dossier.path(), 30).await;
        let annulation = Annulation::new();
        let travail = dossier.path().join("travail");
        let premiere = image_de(&ffmpeg, &clip, Laquelle::Premiere, &travail, &annulation)
            .await
            .unwrap();
        let derniere = image_de(&ffmpeg, &clip, Laquelle::Derniere, &travail, &annulation)
            .await
            .unwrap();
        assert_eq!((premiere.largeur, premiere.hauteur), (96, 64));
        let lumiere = |octets: &[u8]| {
            let png = dossier.path().join("lu.png");
            fs::write(&png, octets).unwrap();
            png
        };
        let a = images_rvb(&ffmpeg, &lumiere(&premiere.octets), 96, 64).await;
        let b = images_rvb(&ffmpeg, &lumiere(&derniere.octets), 96, 64).await;
        let gris_a = point(&a[0], 96, 48, 32)[0];
        let gris_b = point(&b[0], 96, 48, 32)[0];
        // 16 + 4 × 29 = 132 en luminance limitée : environ 135 en RVB plein ; la première est noire.
        assert!(gris_a < 8, "{gris_a}");
        assert!((gris_b - 135).abs() <= 3, "{gris_b}");
        assert!(premiere.apercu.starts_with("data:image/jpeg;base64,/9j/"));
        // Plus longue que le premier recul (12 s) : la dernière quand même, l'image 287 (16 + 4 × 37).
        let long = comptee(&ffmpeg, dossier.path(), 24 * 12).await;
        let fin = image_de(&ffmpeg, &long, Laquelle::Derniere, &travail, &annulation)
            .await
            .unwrap();
        let c = images_rvb(&ffmpeg, &lumiere(&fin.octets), 96, 64).await;
        let gris_c = point(&c[0], 96, 48, 32)[0];
        assert!((gris_c - 172).abs() <= 3, "{gris_c}");
        assert_eq!(fs::read_dir(&travail).unwrap().count(), 0, "rien laissé");
    }

    #[tokio::test]
    async fn ce_qui_n_est_pas_une_video_est_refuse() {
        let Some(ffmpeg) = ffmpeg_d_essai("le refus d'une image").await else {
            return;
        };
        let dossier = tempfile::tempdir().unwrap();
        let annulation = Annulation::new();
        let son = lavfi(&ffmpeg, &dossier.path().join("son.wav"), &["sine=duration=1"], &[]).await;
        let refus = image_de(&ffmpeg, &son, Laquelle::Derniere, dossier.path(), &annulation)
            .await
            .unwrap_err();
        assert_eq!(refus.texte(), "Ce fichier n’est pas une vidéo lisible.");
        let faux = dossier.path().join("faux.mp4");
        fs::write(&faux, b"pas une video").unwrap();
        let refus = image_de(&ffmpeg, &faux, Laquelle::Premiere, dossier.path(), &annulation)
            .await
            .unwrap_err();
        assert_eq!(refus.texte(), "La vidéo n’a pas pu être lue.");
    }
}
