//! Axolithe, la machine : ce que l'ordinateur a et ce qu'il fait tourner pour Axolithe.
//!
//! - `processus` : lancer un programme lié à Axolithe, qui meurt avec le serveur même s'il plante. Le seul
//!   `unsafe` permis vit là, isolé.
//! - `cartes`, `affectation` : les cartes graphiques nommées, les choix de l'utilisateur, où chaque moteur tourne
//!   et ce qu'il reçoit pour cela (public/graphics-cards.mjs, lib/gpu-devices.mjs).
//!
//! - `chemins` : le dossier où mène un chemin écrit dans une réponse.
//! - `commande` : demander quelque chose à un programme du système, borné dans le temps.
//! - `console` : la page de code où un programme de Windows écrit dans sa console.
//! - `tableur` : les signes qu'un tableur de cet ordinateur attend dans un tableau en texte.
//! - `detection`, `composants` : la machine pour le choix de llama.cpp (`detectDevice`), les versions de ce sur
//!   quoi Axolithe tourne (lib/components.mjs).
//! - `direct` : l'ordinateur en direct, sa carte, sa mémoire, son processeur, le disque des modèles (lib/system-live.mjs).
//! - `disques` : les disques fixes, où Axolithe peut s'installer.
//! - `ecran` : ce qu'une fenêtre montre vraiment (Windows).
//! - `eveil` : l'ordinateur retenu éveillé pendant une création.
//! - `renommer` : donner un autre nom ou une autre place sans jamais écraser ce qui s'y trouve.
//! - `systeme` : choisir un fichier, ouvrir un dossier ou un lien, le raccourci du Bureau (lib/file-picker.mjs,
//!   lib/open-folder.mjs, lib/desktop-shortcut.mjs).
//!
//! Ne dépend que d'`axolithe-core`.

pub mod affectation;
pub mod cartes;
pub mod chemins;
pub mod commande;
pub mod composants;
#[allow(unsafe_code, reason = "lire une page de code est un appel du système")]
pub mod console;
pub mod detection;
pub mod direct;
pub mod disques;
#[allow(unsafe_code, reason = "lire ce qu'une fenêtre montre est un appel du système")]
pub mod ecran;
#[allow(unsafe_code, reason = "retenir la veille est un appel du système")]
pub mod eveil;
#[allow(
    unsafe_code,
    reason = "appels du système (Job Object, prctl, kill, kqueue), chacun commenté"
)]
pub mod processus;
#[allow(unsafe_code, reason = "renommer sans écraser est un appel du système")]
pub mod renommer;
pub mod systeme;
#[allow(unsafe_code, reason = "lire un réglage régional est un appel du système")]
pub mod tableur;

use serde_json::{Value, json};

/// Un nombre comme JavaScript l'écrit en JSON : un entier sans « .0 ».
pub fn nombre_json(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9_007_199_254_740_992.0 {
        json!(valeur as i64)
    } else {
        json!(valeur)
    }
}
