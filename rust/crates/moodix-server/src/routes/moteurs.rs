//! Les moteurs (étape 4, `moodix-engines`) : le chat local (démarrer, arrêter, ses réglages), la mémoire rendue, la dictée et la voix. `/api/settings` écrit aussi les réglages de la génération (étape 5).
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Moteurs, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    post("/api/config", Moteurs, 4),
    post("/api/settings", Moteurs, 4),
    post("/api/start", Moteurs, 4),
    post("/api/stop", Moteurs, 4),
    post("/api/memory/free", Moteurs, 4),
    post("/api/studio/release", Moteurs, 4),
    post("/api/generation/test", Moteurs, 4),
    get("/api/dictation", Moteurs, 4),
    post("/api/dictation/transcribe", Moteurs, 4),
    post("/api/dictation/download", Moteurs, 4),
    post("/api/dictation/cancel", Moteurs, 4),
    post("/api/dictation/remove", Moteurs, 4),
    post("/api/dictation/settings", Moteurs, 4),
    post("/api/dictation/warm", Moteurs, 4),
    get("/api/voice", Moteurs, 4),
    get("/api/voice/samples/{echantillon}", Moteurs, 4),
    post("/api/voice/samples", Moteurs, 4),
    post("/api/voice/import", Moteurs, 4),
    post("/api/voice/speak", Moteurs, 4),
    post("/api/voice/download", Moteurs, 4),
    post("/api/voice/cancel", Moteurs, 4),
    post("/api/voice/settings", Moteurs, 4),
];
