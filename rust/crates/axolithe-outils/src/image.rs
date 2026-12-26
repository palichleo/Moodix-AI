//! Une image lue par l'agent est montrée au modèle comme une image, non comme un fichier binaire (Agentix la
//! refusait : « Cannot read binary file »). Sa copie réduite est celle qu'Axolithe fait déjà pour une image jointe
//! (`axolithe_media::copie::copie_reduite` : 1024 pixels au plus, PNG ou JPEG, le plus léger) ; elle est donnée de
//! l'extérieur (`Images`), seulement quand le modèle voit les images.

use std::path::Path;

use axolithe_core::{Annulation, Probleme};
use futures_util::future::BoxFuture;

/// Ce qui fait d'un fichier image une adresse `data:` que le modèle voit.
pub trait Images: Send + Sync {
    fn copie<'a>(&'a self, chemin: &'a Path, annulation: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>>;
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
