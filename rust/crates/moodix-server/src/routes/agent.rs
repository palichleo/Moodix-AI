//! L'agent (étape 6, `moodix-agent`) : les demandes au modèle hors d'une conversation (baguette, plans, bobine), ce qu'il lit des prises et des références. Le chat, son contexte et le nom d'une conversation : `tours.rs` ; les modèles distants et leurs comptes : `distants.rs`.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Agent, RouteConnue, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    post("/api/studio/enrich", Agent, 6),
    post("/api/montages/describe", Agent, 6),
    post("/api/montages/arrange", Agent, 6),
    post("/api/gallery/analysis", Agent, 6),
    post("/api/gallery/review", Agent, 6),
    post("/api/gallery/read", Agent, 6),
    post("/api/resources/read", Agent, 6),
];
