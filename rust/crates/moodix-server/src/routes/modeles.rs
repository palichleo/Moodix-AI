//! Les modèles (étape 3, `moodix-models`) : « Vos LLM », la page Modèles, la table des usages, les téléchargements et llama.cpp.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Modeles, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/api/generation", Modeles, 3),
    post("/api/generation/assets", Modeles, 3),
    post("/api/generation/tokenizer", Modeles, 3),
    post("/api/generation/workflows", Modeles, 3),
    post("/api/generation/models/version", Modeles, 3),
    post("/api/generation/reset", Modeles, 3),
    post("/api/generation/unhide", Modeles, 3),
    get("/api/models", Modeles, 3),
    post("/api/models/add", Modeles, 3),
    post("/api/models/locate", Modeles, 3),
    post("/api/models/select", Modeles, 3),
    post("/api/models/remove", Modeles, 3),
    get("/api/llm/advice", Modeles, 3),
    post("/api/llm/advice/download", Modeles, 3),
    post("/api/llm/advice/cancel", Modeles, 3),
    get("/api/llama", Modeles, 3),
    get("/api/llama/news", Modeles, 3),
    post("/api/llama/check", Modeles, 3),
    post("/api/llama/install", Modeles, 3),
    get("/api/downloads", Modeles, 3),
    post("/api/downloads/start", Modeles, 3),
    post("/api/downloads/cancel", Modeles, 3),
    post("/api/downloads/token", Modeles, 3),
    get("/api/model-licenses", Modeles, 3),
    get("/api/capabilities", Modeles, 3),
    post("/api/capabilities/default", Modeles, 3),
    post("/api/capabilities/words", Modeles, 3),
];
