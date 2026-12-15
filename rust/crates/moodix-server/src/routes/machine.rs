//! La machine (étape 3, `moodix-machine`) : l'ordinateur en direct, les versions des composants, les fichiers, dossiers et liens ouverts par le système.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Machine, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/api/system", Machine, 3),
    get("/api/system/live", Machine, 3),
    get("/api/components", Machine, 3),
    post("/api/links/open", Machine, 3),
    post("/api/files/open", Machine, 3),
    post("/api/files/choose", Machine, 3),
];
