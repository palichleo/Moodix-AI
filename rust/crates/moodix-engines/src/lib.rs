//! Moodix, les moteurs : les programmes qui font le travail, lancés et suivis d'ici (étape 4).
//!
//! - `llama` : un llama-server lancé par Moodix, son lancement, son état, son arrêt (lib/engine.mjs) ; celui du
//!   chat, et ceux de la dictée et de la voix.
//! - `contexte` : ce qu'une conversation prend du contexte du modèle local (lib/context-count.mjs).
//! - `dictee`, `voix` : leurs llama-server à eux (lib/dictation.mjs, lib/voice.mjs).
//! - `python` : le moteur des créations, son environnement et son protocole (lib/generation-worker.mjs).
//!
//! Dépend de `moodix-core`, `moodix-machine`, `moodix-models` et `moodix-net`.

pub mod builds;
pub mod contexte;
pub mod dictee;
pub mod etat;
mod formulaire;
pub mod llama;
pub mod place;
pub mod python;
pub mod reglages;
pub mod son;
pub mod telechargement;
mod texte;
pub mod voix;

/// Le corps JSON d'une réponse d'un moteur.
pub(crate) async fn lire_json(reponse: reqwest::Response) -> Result<serde_json::Value, moodix_core::Probleme> {
    let octets = reponse.bytes().await.map_err(moodix_core::Probleme::interne)?;
    serde_json::from_slice(&octets).map_err(moodix_core::Probleme::interne)
}
