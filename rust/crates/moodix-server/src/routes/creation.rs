//! La création (étape 5, `moodix-create`) : propositions et créations, le Studio, la maquette d'une vidéo, les créations cloud.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Creation, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/media/job-preview/{travail}/{image}", Creation, 5),
    get("/api/studio", Creation, 5),
    post("/api/studio/preset", Creation, 5),
    get("/api/studio/maquette", Creation, 5),
    get("/api/studio/scene/{scene}", Creation, 5),
    post("/api/studio/scene", Creation, 5),
    post("/api/studio/guide", Creation, 5),
    get("/api/tools/actions", Creation, 5),
    get("/api/tools/job", Creation, 5),
    post("/api/tools/action", Creation, 5),
    post("/api/tools/execute", Creation, 5),
    post("/api/tools/cancel", Creation, 5),
    post("/api/tools/revise", Creation, 5),
    post("/api/tools/again", Creation, 5),
    post("/api/tools/series", Creation, 5),
    post("/api/tools/remake", Creation, 5),
    post("/api/tools/animate", Creation, 5),
    post("/api/tools/recover", Creation, 5),
    post("/api/tools/leave", Creation, 5),
    post("/api/auto-launch", Creation, 5),
    get("/api/cloud", Creation, 5),
    get("/api/cloud/spending", Creation, 5),
    get("/api/cloud/catalog", Creation, 5),
    post("/api/cloud/spending/seen", Creation, 5),
    post("/api/cloud/lost/seen", Creation, 5),
    post("/api/cloud/lost/find", Creation, 5),
    post("/api/cloud/creations", Creation, 5),
    post("/api/cloud/cap", Creation, 5),
    post("/api/cloud/data", Creation, 5),
    post("/api/cloud/key", Creation, 5),
    post("/api/cloud/via", Creation, 5),
    post("/api/cloud/spent", Creation, 5),
    post("/api/cloud/models", Creation, 5),
];
