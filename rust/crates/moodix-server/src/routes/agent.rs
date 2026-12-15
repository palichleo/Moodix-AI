//! L'agent (étape 6, `moodix-agent`) : le chat, le compte du contexte, les modèles distants et leurs comptes, les demandes au modèle hors d'une conversation (baguette, plans, bobine, nom d'une conversation), ce qu'il lit des prises et des références.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Agent, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    post("/api/chat", Agent, 6),
    post("/api/context", Agent, 6),
    post("/api/history/title", Agent, 6),
    post("/api/studio/enrich", Agent, 6),
    post("/api/montages/describe", Agent, 6),
    post("/api/montages/arrange", Agent, 6),
    post("/api/gallery/analysis", Agent, 6),
    post("/api/gallery/review", Agent, 6),
    post("/api/gallery/read", Agent, 6),
    post("/api/resources/read", Agent, 6),
    get("/api/remote", Agent, 6),
    get("/api/remote/options", Agent, 6),
    post("/api/remote/provider", Agent, 6),
    post("/api/remote/forget", Agent, 6),
    post("/api/remote/choice", Agent, 6),
    post("/api/remote/claude/install", Agent, 6),
    post("/api/remote/save", Agent, 6),
    post("/api/remote/remove", Agent, 6),
    post("/api/remote/select", Agent, 6),
    post("/api/remote/test", Agent, 6),
    post("/api/remote/models", Agent, 6),
    post("/api/remote/chatgpt/start", Agent, 6),
    post("/api/remote/chatgpt/cancel", Agent, 6),
    post("/api/remote/openrouter/start", Agent, 6),
    post("/api/remote/openrouter/cancel", Agent, 6),
];
