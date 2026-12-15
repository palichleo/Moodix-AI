//! Les fiches (étape 2, `moodix-store`) : conversations, projets, prises, références, bobines, distribution, corbeille, et leurs fichiers servis.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Donnees, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/media/previews/{conversation}", Donnees, 2),
    get("/media/attachments/{conversation}/{fichier}", Donnees, 2),
    get("/media/generated/{conversation}/{creation}/{sortie}", Donnees, 2),
    get("/media/pictures/{conversation}/{creation}/{sortie}", Donnees, 2),
    get("/media/resources/{reference}/{partie}", Donnees, 2),
    get("/api/resources", Donnees, 2),
    post("/api/attachments", Donnees, 2),
    get("/api/attachments/{conversation}/{fichier}", Donnees, 2),
    post("/api/resources/upload", Donnees, 2),
    post("/api/resources/update", Donnees, 2),
    post("/api/resources/delete", Donnees, 2),
    post("/api/distribution/import", Donnees, 2),
    get("/api/distribution/{projet}", Donnees, 2),
    post("/api/distribution/save", Donnees, 2),
    post("/api/distribution/remove", Donnees, 2),
    get("/api/montages/{projet}", Donnees, 2),
    get("/api/montages/{projet}/{bobine}", Donnees, 2),
    post("/api/montages/save", Donnees, 2),
    post("/api/montages/remove", Donnees, 2),
    post("/api/montages/rename", Donnees, 2),
    post("/api/montages/restore", Donnees, 2),
    get("/api/project-gallery/{projet}", Donnees, 2),
    get("/api/takes/preview", Donnees, 2),
    get("/api/library", Donnees, 2),
    get("/api/takes/conversations", Donnees, 2),
    get("/api/gallery/{conversation}", Donnees, 2),
    get("/api/gallery/{conversation}/{creation}", Donnees, 2),
    get("/api/gallery/{conversation}/{creation}/{sortie}", Donnees, 2),
    post("/api/gallery/persist", Donnees, 2),
    post("/api/gallery/mark", Donnees, 2),
    post("/api/studio/delete", Donnees, 2),
    get("/api/projects", Donnees, 2),
    post("/api/projects/save", Donnees, 2),
    post("/api/projects/delete", Donnees, 2),
    post("/api/projects/move", Donnees, 2),
    post("/api/preferences", Donnees, 2),
    get("/api/history", Donnees, 2),
    get("/api/history/trash", Donnees, 2),
    get("/api/history/{conversation}", Donnees, 2),
    post("/api/history/save", Donnees, 2),
    post("/api/history/rename", Donnees, 2),
    post("/api/history/delete", Donnees, 2),
    post("/api/history/restore", Donnees, 2),
    post("/api/history/erase", Donnees, 2),
    post("/api/history/clear", Donnees, 2),
    post("/api/takes/restore", Donnees, 2),
    post("/api/takes/erase", Donnees, 2),
];
