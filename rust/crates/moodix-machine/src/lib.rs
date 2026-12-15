//! Moodix, la machine : ce que l'ordinateur a et ce qu'il fait tourner pour Moodix.
//!
//! - `processus` : lancer un programme lié à Moodix, qui meurt avec le serveur même s'il plante. Le seul
//!   `unsafe` permis vit là, isolé.
//!
//! À venir dans cette étape :
//! - `cartes` : les cartes graphiques lues, leur mémoire libre et prise, le choix de la carte de chaque moteur
//!   (lib/gpu-devices.mjs, lib/system-live.mjs, public/graphics-cards.mjs).
//! - `memoire` : la mémoire vive libre et totale, le disque des modèles.
//! - `systeme` : choisir un fichier (lib/file-picker.mjs), ouvrir un dossier ou un lien (lib/open-folder.mjs).

#[allow(
    unsafe_code,
    reason = "appels du système (Job Object, prctl, kill, kqueue), chacun commenté"
)]
pub mod processus;
