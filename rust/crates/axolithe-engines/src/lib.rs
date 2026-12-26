//! Axolithe, les moteurs : les programmes qui font le travail, lancés et suivis d'ici (étape 4).
//!
//! - `llama` : un llama-server lancé par Axolithe, son lancement, son état, son arrêt (lib/engine.mjs) ; celui du
//!   chat, et ceux de la dictée et de la voix.
//! - `contexte` : ce qu'une conversation prend du contexte du modèle local (lib/context-count.mjs).
//! - `dictee`, `voix` : leurs llama-server à eux (lib/dictation.mjs, lib/voice.mjs).
//! - `python` : le moteur des créations, son environnement et son protocole (lib/generation-worker.mjs).
//!
//! Dépend d'`axolithe-core`, `axolithe-machine`, `axolithe-models` et `axolithe-net`.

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
pub(crate) async fn lire_json(reponse: reqwest::Response) -> Result<serde_json::Value, axolithe_core::Probleme> {
    let octets = reponse.bytes().await.map_err(axolithe_core::Probleme::interne)?;
    serde_json::from_slice(&octets).map_err(axolithe_core::Probleme::interne)
}
