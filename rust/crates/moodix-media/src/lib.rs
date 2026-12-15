//! Moodix, les médias : ce qui se lit et s'écrit des fichiers des prises (étape 7).
//!
//! - `fiche` : les réglages d'une création écrits dans son fichier (PNG, MP4, WAV, GLB), jamais un chemin local.
//! - `ondes` : l'onde d'un son pour sa vignette.
//! - `ffmpeg` : le programme FFmpeg, trouvé ou téléchargé, lancé lié à Moodix ; `sonde` : ce que dit un fichier.
//! - `film` : l'onde et la bande d'images d'une prise ; `image_fixe` : la première ou la dernière image d'une vidéo.
//! - `assemblage` : un film assemblé de prises (ce que faisait runner/video/montage.py).
//!
//! Les médias restent des fichiers ordinaires. Dépend de `moodix-core`, `moodix-machine` et `moodix-net` ; jamais
//! du store : les bobines et les prises arrivent ici par des types à cette crate.

pub mod assemblage;
pub mod ffmpeg;
pub mod fiche;
pub mod film;
pub mod image_fixe;
pub mod ondes;
pub mod sonde;

#[cfg(test)]
mod essais_communs;
