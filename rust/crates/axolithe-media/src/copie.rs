//! La copie réduite d'une image pour le modèle de chat, faite ici quand aucune page ne l'a faite (`compressImage` de
//! public/images.mjs, son canevas remplacé par FFmpeg) : son plus grand côté à la part du message qui lui revient
//! (1024 pixels pour une seule), en PNG ou en JPEG, le plus léger des deux, en adresse `data:`.

use std::fs;
use std::path::Path;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};

use crate::ffmpeg::{self, Ffmpeg, Lancement, args, debut, fichier};
use crate::image_fixe::base64;

const DELAI: Duration = Duration::from_secs(60);

/// Le plus grand côté d'une copie quand le message en a `nombre` (`imageBudget`) : 4 millions de pixels partagés,
/// 1024 au plus.
pub fn cote_max(nombre: usize) -> u32 {
    let part = 4_000_000.0 / nombre.max(1) as f64;
    (part.sqrt().floor() as u32).min(1024)
}

/// La copie réduite de l'image `chemin`. `travail` : un dossier de l'application où ses fichiers passent, puis
/// partent.
pub async fn copie_reduite(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    nombre: usize,
    travail: &Path,
    annulation: &Annulation,
) -> Result<String, Probleme> {
    let dossier = travail.join(format!("copie-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let cote = cote_max(nombre);
    let mesure = format!("scale='min({cote},iw)':'min({cote},ih)':force_original_aspect_ratio=decrease:flags=bicubic");
    let fait = async {
        let mut ecrites = Vec::new();
        for (nom, codec, plus) in [
            ("copie.png", "png", Vec::new()),
            ("copie.jpg", "mjpeg", args(["-q:v", "3"])),
        ] {
            let sortie = dossier.join(nom);
            let mut arguments = debut();
            arguments.push("-i".into());
            arguments.push(fichier(chemin));
            arguments.extend(args(["-vf", mesure.as_str(), "-frames:v", "1", "-pix_fmt"]));
            arguments.push(if codec == "png" {
                "rgb24".into()
            } else {
                "yuvj420p".into()
            });
            arguments.extend(plus);
            arguments.extend(args(["-f", "image2", "-c:v", codec]));
            arguments.push(fichier(&sortie));
            let lancement = Lancement {
                delai: Some(DELAI),
                ..Lancement::default()
            };
            ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement, annulation, |_| {})
                .await
                .map_err(|echec| echec.probleme(Code::ImageIntrouvable))?;
            let octets = fs::read(&sortie).map_err(Probleme::interne)?;
            ecrites.push((if codec == "png" { "png" } else { "jpeg" }, octets));
        }
        let (genre, octets) = ecrites
            .into_iter()
            .min_by_key(|(_, octets)| octets.len())
            .ok_or_else(|| Probleme::new(Code::ImageIntrouvable))?;
        Ok(format!("data:image/{genre};base64,{}", base64(&octets)))
    }
    .await;
    let _ = fs::remove_dir_all(&dossier);
    fait
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_cote_d_une_copie_est_celui_de_la_page() {
        assert_eq!(cote_max(1), 1024);
        assert_eq!(cote_max(4), 1000);
        assert_eq!(cote_max(20), 447);
    }
}
