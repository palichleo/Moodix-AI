//! Les médias (étape 7, `moodix-media`) : vignettes, films et ondes des prises, sons importés, exports des bobines, archives ZIP.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.

use axum::Router;

use crate::etat::Etat;
use crate::inventaire::{Domaine::Medias, RouteConnue, get, post};

pub fn routes() -> Router<Etat> {
    Router::new()
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/media/thumbs/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/films/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/strips/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/waves/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/zips/{archive}", Medias, 7),
    get("/media/montage-sounds/{projet}/{fichier}", Medias, 7),
    get("/media/montage-waves/{projet}/{fichier}", Medias, 7),
    post("/api/gallery/thumbnail", Medias, 7),
    post("/api/gallery/thumbnail-colors", Medias, 7),
    get("/api/montage-sounds/{projet}", Medias, 7),
    post("/api/montages/import-sound", Medias, 7),
    get("/api/montages/autoexport", Medias, 7),
    post("/api/montages/autoexport", Medias, 7),
    post("/api/montages/export", Medias, 7),
    post("/api/montages/export-takes", Medias, 7),
    post("/api/takes/zip", Medias, 7),
];
