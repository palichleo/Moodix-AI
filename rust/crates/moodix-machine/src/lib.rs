//! Moodix, la machine : ce que l'ordinateur a et ce qu'il fait tourner pour Moodix.
//!
//! - `processus` : lancer un programme lié à Moodix, qui meurt avec le serveur même s'il plante. Le seul
//!   `unsafe` permis vit là, isolé.
//! - `cartes`, `affectation` : les cartes graphiques nommées, les choix de l'utilisateur, où chaque moteur tourne
//!   et ce qu'il reçoit pour cela (public/graphics-cards.mjs, lib/gpu-devices.mjs).
//!
//! À venir dans cette étape :
//! - `direct` : l'ordinateur en direct, sa carte, sa mémoire, son processeur, le disque des modèles (lib/system-live.mjs).
//! - `systeme` : choisir un fichier (lib/file-picker.mjs), ouvrir un dossier ou un lien (lib/open-folder.mjs).
//!
//! Ne dépend que de `moodix-core`.

pub mod affectation;
pub mod cartes;
#[allow(
    unsafe_code,
    reason = "appels du système (Job Object, prctl, kill, kqueue), chacun commenté"
)]
pub mod processus;

use serde_json::{Value, json};

/// Un nombre comme JavaScript l'écrit en JSON : un entier sans « .0 ».
pub fn nombre_json(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9_007_199_254_740_992.0 {
        json!(valeur as i64)
    } else {
        json!(valeur)
    }
}
