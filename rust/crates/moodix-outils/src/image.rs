//! Une image lue par l'agent est montrée au modèle comme une image, non comme un fichier binaire (Agentix la
//! refusait : « Cannot read binary file »). Sa copie réduite est celle que Moodix fait déjà pour une image jointe
//! (`moodix_media::copie::copie_reduite` : 1024 pixels au plus, PNG ou JPEG, le plus léger) ; elle est donnée de
//! l'extérieur (`Images`), seulement quand le modèle voit les images.

use std::path::{Path, PathBuf};

use futures_util::future::BoxFuture;
use moodix_core::{Annulation, Probleme};
use moodix_media::copie::copie_reduite;
use moodix_media::ffmpeg::Ffmpeg;

/// Ce qui fait d'un fichier image une adresse `data:` que le modèle voit.
pub trait Images: Send + Sync {
    fn copie<'a>(&'a self, chemin: &'a Path, annulation: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>>;
}

/// La copie réduite de Moodix, faite par FFmpeg dans un dossier de travail de l'application.
pub struct ParFfmpeg {
    pub ffmpeg: Ffmpeg,
    pub travail: PathBuf,
}

impl Images for ParFfmpeg {
    fn copie<'a>(&'a self, chemin: &'a Path, annulation: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>> {
        // Une seule image dans le résultat : la part entière lui revient.
        Box::pin(copie_reduite(&self.ffmpeg, chemin, 1, &self.travail, annulation))
    }
}

/// Le fichier commence-t-il comme une image (PNG, JPEG, GIF, WebP, BMP) ?
pub fn est_une_image(debut: &[u8]) -> bool {
    debut.starts_with(b"\x89PNG\r\n\x1a\n")
        || debut.starts_with(&[0xFF, 0xD8, 0xFF])
        || debut.starts_with(b"GIF87a")
        || debut.starts_with(b"GIF89a")
        || (debut.starts_with(b"RIFF") && debut.get(8..12) == Some(b"WEBP"))
        || debut.starts_with(b"BM")
}
