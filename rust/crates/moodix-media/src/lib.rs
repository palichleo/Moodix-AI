//! Moodix, les médias : ce qui se lit et s'écrit des fichiers des prises (étape 7).
//!
//! Frontière prévue :
//! - `vignettes` : les petites images faites par la page, gardées et servies (lib/thumbnails.mjs).
//! - `ondes`, `films` : l'onde d'un son, la bande d'images d'une vidéo (lib/wave-levels.mjs, lib/take-film.mjs).
//! - `export` : les bobines assemblées par FFmpeg, piloté d'ici (lib/montage-export.mjs, lib/reel-export.mjs,
//!   lib/montage-sounds.mjs), sur le processeur (`Lieu::Processeur` de la file de travail).
//! - `archives` : le ZIP de prises choisies (lib/takes-zip.mjs).
//!
//! Les médias restent des fichiers ordinaires, avec leurs réglages dedans (lib/media-info.mjs).
//! Dépend de `moodix-core` et `moodix-machine`.
