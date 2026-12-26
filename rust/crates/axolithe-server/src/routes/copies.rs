//! Les copies de modèles des versions d'avant (`model-cache`, `axolithe_models::copies`), vues de la page :
//! `GET /api/models/copies`, leur liste et la place qu'elles prennent ; `POST /api/models/copies/effacer`
//! (`{names}`), au clic de l'utilisateur seulement. Axolithe n'en efface jamais de lui-même.

use std::path::PathBuf;

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Value, json};

use axolithe_core::Probleme;
use axolithe_models::copies;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/models/copies", route_get(lire))
        .route("/api/models/copies/effacer", route_post(effacer))
}

fn dossier(etat: &Etat) -> PathBuf {
    etat.dossiers.donnees.join("model-cache")
}

/// Un travail sur ce dossier, hors des tâches du serveur.
async fn sur_le_disque<T: Send + 'static>(travail: impl FnOnce() -> T + Send + 'static) -> Result<T, Probleme> {
    tokio::task::spawn_blocking(travail).await.map_err(Probleme::interne)
}

fn vue(liste: &[copies::Copie]) -> Value {
    json!({ "copies": liste, "bytes": liste.iter().map(|copie| copie.bytes).sum::<u64>() })
}

async fn lire(State(etat): State<Etat>) -> Resultat {
    let dossier = dossier(&etat);
    let liste = sur_le_disque(move || copies::lister(&dossier)).await?;
    Ok(json(StatusCode::OK, &vue(&liste)))
}

async fn effacer(State(etat): State<Etat>, demande: Request) -> Resultat {
    let (parties, corps_) = demande.into_parts();
    let lu = corps::json(&parties.headers, corps_, corps::LIMITE).await?;
    let noms: Vec<String> = lu["names"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect();
    let dossier = dossier(&etat);
    let (rendus, liste) = sur_le_disque(move || {
        let rendus = copies::effacer(&dossier, &noms)?;
        Ok::<_, Probleme>((rendus, copies::lister(&dossier)))
    })
    .await??;
    let mut reponse = vue(&liste);
    reponse["freed"] = json!(rendus);
    Ok(json(StatusCode::OK, &reponse))
}
