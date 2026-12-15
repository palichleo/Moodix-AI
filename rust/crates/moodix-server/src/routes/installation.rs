//! L'installation et les mises à jour (étape 9, `moodix-setup`) : le premier lancement, le raccourci, les mises à jour et la session gardée pour elles.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Installation, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/api/setup", Installation, 9),
    post("/api/setup/python", Installation, 9),
    post("/api/setup/folder", Installation, 9),
    get("/api/shortcut", Installation, 9),
    post("/api/shortcut", Installation, 9),
    get("/api/updates", Installation, 9),
    get("/api/updates/install", Installation, 9),
    post("/api/updates/install", Installation, 9),
    get("/api/updates/session", Installation, 9),
    post("/api/updates/session/clear", Installation, 9),
];
